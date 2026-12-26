import fs from 'fs';
import { chromium } from 'playwright';

import { decrypt } from '../utils/encryption.js';

const DEFAULT_SSO_URL =
  'https://sso.garena.com/universal/login?app_id=10100&redirect_uri=https%3A%2F%2Faccount.garena.com%2F&locale=en-SG';

const TIMEOUT_MS = Number(process.env.VERIFY_TIMEOUT_MS) || 25000;
const MIN_INTERVAL_MS = Number(process.env.VERIFY_MIN_INTERVAL_MS) || 3000;
const HEADLESS = process.env.VERIFY_BROWSER_HEADLESS !== 'false';
const MAX_ATTEMPTS = 2;
const SYSTEM_CHROME_PATHS = [
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable',
];
const MISSING_BROWSER_MESSAGE =
  'Trình duyệt Playwright chưa được cài trên server. Chạy: npx playwright install chromium ' +
  '(hoặc cài Chromium hệ thống / đặt VERIFY_CHROME_PATH tới file chrome/chromium).';

// Dấu hiệu cần admin xác minh tay. Không tự giải CAPTCHA/OTP/xác minh thiết bị.
const CHALLENGE_PATTERN = new RegExp(String.raw`
  captcha|recaptcha|hcaptcha|turnstile|verify\s+you\s+are\s+human|
  security\s+(verification|check)|one[-\s]?time\s+(password|code)|\botp\b|\b2fa\b|
  authenticator|verify\s+your\s+device|device\s+verification|
  sms\s+code|email\s+code|confirmation\s+code|
  xác\s+minh\s+(mã|thiết\s+bị|bảo\s+mật)|mã\s+xác\s+minh
`, 'i');

const FAILURE_PATTERN = new RegExp(String.raw`
  invalid\s+(username|account|password|login)|incorrect\s+(username|account|password)|
  wrong\s+(username|password)|password\s+is\s+incorrect|account\s+(does\s+not\s+exist|not\s+found)|
  username\s+or\s+password|account\s+or\s+password|login\s+failed|sign\s+in\s+failed|
  authentication\s+failed|account\s+(has\s+been\s+)?(locked|disabled|banned)|too\s+many\s+(failed\s+)?attempts|
  sai\s+(tài\s+khoản|mật\s+khẩu|đăng\s+nhập)|tài\s+khoản\s+(không\s+tồn\s+tại|hoặc\s+mật\s+khẩu)|
  mật\s+khẩu\s+không\s+đúng|đăng\s+nhập\s+thất\s+bại
`, 'i');

const LOGGED_IN_PATTERN = new RegExp(String.raw`
  log\s*out|sign\s*out|đăng\s*xuất|change\s+password|bind\s+mobile\s+phone|
  security\s+level|my\s+account|tài\s+khoản\s+của\s+tôi|account\s+info
`, 'i');

const USER_SELECTORS = [
  'input[name="username"]',
  'input[name="account"]',
  'input[name="login"]',
  'input#username',
  'input[placeholder*="username" i]',
  'input[placeholder*="email" i]',
  'input[type="text"]',
];

const PASS_SELECTORS = [
  'input[name="password"]',
  'input#password',
  'input[type="password"]',
];

const SUBMIT_SELECTORS = [
  'button[type="submit"]',
  'input[type="submit"]',
  'button:has-text("Sign In")',
  'button:has-text("Log In")',
  'button:has-text("Đăng nhập")',
];

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Mở Chromium: ưu tiên VERIFY_CHROME_PATH, rồi trình duyệt bundled của Playwright,
 * cuối cùng fallback sang Chromium/Chrome cài sẵn trên hệ thống (phổ biến trên Linux).
 */
async function launchBrowser() {
  const configured = process.env.VERIFY_CHROME_PATH?.trim();
  if (configured) {
    if (!fs.existsSync(configured)) {
      throw new Error(`VERIFY_CHROME_PATH không tồn tại: ${configured}`);
    }
    return chromium.launch({ headless: HEADLESS, executablePath: configured });
  }

  try {
    return await chromium.launch({ headless: HEADLESS });
  } catch (error) {
    if (!/executable doesn't exist/i.test(error?.message || '')) {
      throw error;
    }
    const systemPath = SYSTEM_CHROME_PATHS.find((p) => fs.existsSync(p));
    if (systemPath) {
      console.warn(`[Verify] Dùng Chromium hệ thống: ${systemPath}`);
      return chromium.launch({ headless: HEADLESS, executablePath: systemPath });
    }
    throw new Error(MISSING_BROWSER_MESSAGE);
  }
}

/** Xoá mọi đoạn credentials có thể lọt vào reason/error message hoặc log. */
function sanitize(text, secrets, max = 300) {
  let out = String(text || '');
  for (const secret of secrets) {
    if (secret && secret.length >= 3) {
      out = out.split(secret).join('***');
    }
  }
  return out.slice(0, max);
}

function snippet(text, secrets, max = 300) {
  return sanitize(String(text || '').replace(/\s+/g, ' ').trim(), secrets, max);
}

function verifyLog(prefix, message) {
  console.log(`[Verify][${prefix || 'unknown'}] ${message}`);
}

async function findFirstVisible(page, selectors, label, prefix, secrets) {
  for (const selector of selectors) {
    const locator = page.locator(selector).first();
    try {
      await locator.waitFor({ state: 'visible', timeout: 3000 });
      verifyLog(prefix, `Tìm thấy ${label}: ${selector}`);
      return { locator, selector };
    } catch {
      // Thử selector tiếp theo.
    }
  }
  verifyLog(prefix, `Không tìm thấy ${label} trong ${selectors.length} selector`);
  return null;
}

/**
 * Thực hiện 1 lượt đăng nhập thử. Trả về { status, reason, durationMs, checkedAt }.
 * Không bao giờ trả về credentials hoặc nội dung trang chứa credentials.
 */
async function attemptLogin({ username, password, ssoUrl, timeoutMs, secrets, prefix, attempt }) {
  let browser = null;
  let context = null;
  const startedAt = Date.now();
  const tag = `${prefix} (lần ${attempt})`;
  const result = (status, reason, extra = {}) => {
    const durationMs = Date.now() - startedAt;
    verifyLog(tag, `KẾT QUẢ: ${status} | ${reason} | ${durationMs}ms`);
    return { status, reason, durationMs, checkedAt: new Date(), ...extra };
  };

  try {
    verifyLog(tag, `Khởi động Chromium...`);
    browser = await launchBrowser();
    context = await browser.newContext({
      locale: 'en-SG',
      viewport: { width: 1280, height: 800 },
    });
    const page = await context.newPage();

    // Log mạng/console để biết Garena phản hồi gì trong lúc kiểm tra (luôn lọc secrets, bỏ query string).
    let antiBotBlock = null;
    page.on('response', async (response) => {
      const cleanUrl = response.url().split('?')[0];
      if (!/api\/|prelogin|login|captcha|verify/i.test(cleanUrl)) return;
      const status = response.status();
      verifyLog(tag, `[Network] ${status} ${response.request().method()} ${sanitize(cleanUrl, secrets)}`);
      if (status >= 400) {
        const text = await response.text().catch(() => '');
        verifyLog(tag, `[Network][Body] ${snippet(text, secrets)}`);
        // 403 /api/prelogin + geo.captcha-delivery.com là DataDome chặn bot theo IP,
        // xảy ra trước khi Garena kiểm tra mật khẩu → không phải dấu hiệu đúng tài khoản.
        if ((status === 403 || status === 429) &&
            /captcha-delivery\.com|geo\.captcha|datadome/i.test(`${cleanUrl} ${text}`)) {
          antiBotBlock = `Garena chặn tự động (HTTP ${status} tại ${sanitize(cleanUrl, secrets)})`;
          verifyLog(tag, `[AntiBot] ${antiBotBlock}`);
        }
      }
    });
    page.on('requestfailed', (req) => {
      verifyLog(tag, `[Network][FAIL] ${req.method()} ${sanitize(req.url().split('?')[0], secrets)} | ${sanitize(req.failure()?.errorText, secrets)}`);
    });
    page.on('console', (msg) => {
      if (msg.type() === 'error') verifyLog(tag, `[Console] ${snippet(msg.text(), secrets)}`);
    });
    page.on('dialog', (dialog) => {
      verifyLog(tag, `[Dialog] ${dialog.type()}: ${snippet(dialog.message(), secrets)}`);
    });

    verifyLog(tag, `Mở SSO: ${ssoUrl}`);
    await page.goto(ssoUrl, { waitUntil: 'domcontentloaded', timeout: timeoutMs });
    // Chờ JS/hydrate của Garena ổn định trước khi thao tác, tránh bấm nút khi chưa gắn handler.
    await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {});

    // Nếu đã có dấu hiệu challenge ngay từ trang đăng nhập → chuyển tay luôn.
    let bodyText = await page.locator('body').innerText().catch(() => '');
    let title = await page.title().catch(() => '');
    verifyLog(tag, `Đã tải trang | url=${page.url()} | title=${snippet(title, secrets)} | body=${snippet(bodyText, secrets)}`);
    const frames = page.frames().map((f) => f.url()).filter(Boolean);
    if (frames.length > 1) verifyLog(tag, `Iframe: ${frames.map((u) => snippet(u, secrets)).join(' ; ')}`);

    if (CHALLENGE_PATTERN.test(bodyText)) {
      return result('needs_manual', 'Trang đăng nhập yêu cầu xác minh bảo mật (CAPTCHA/OTP); cần admin kiểm tra tay');
    }

    const userField = await findFirstVisible(page, USER_SELECTORS, 'ô username', tag, secrets);
    const passField = await findFirstVisible(page, PASS_SELECTORS, 'ô password', tag, secrets);
    if (!userField || !passField) {
      return result('needs_manual', 'Không tìm thấy form đăng nhập trên trang SSO; cần admin kiểm tra tay');
    }

    await userField.locator.fill(username);
    await passField.locator.fill(password);
    verifyLog(tag, `Đã điền form`);

    const submit = await findFirstVisible(page, SUBMIT_SELECTORS, 'nút đăng nhập', tag, secrets);
    const clickSubmit = async (label) => {
      if (submit) {
        await submit.locator.click({ timeout: 5000 })
          .catch((e) => verifyLog(tag, `Click submit cảnh báo: ${sanitize(e?.message, secrets)}`));
        verifyLog(tag, `Đã bấm submit (${label}: ${submit.selector})`);
      } else {
        await passField.locator.press('Enter').catch(() => {});
        verifyLog(tag, `Không có nút submit → bấm Enter (${label})`);
      }
    };

    await clickSubmit('lần 1');
    // Garena khoá các ô input khi request đăng nhập đang chạy; nếu không bị khoá
    // sau 3s thì handler JS có thể chưa gắn → bấm lại lần 2.
    let submitted = false;
    for (let i = 0; i < 6; i++) {
      submitted = await passField.locator.isDisabled().catch(() => false);
      if (submitted) break;
      await sleep(500);
    }
    verifyLog(tag, submitted ? 'Xác nhận request đăng nhập đã được gửi (ô password bị khoá)' : 'Chưa thấy ô password bị khoá sau khi bấm submit');
    if (!submitted) await clickSubmit('lần 2');

    // Chờ tín hiệu phân loại cho tới hết timeout; log mỗi khi URL/nội dung đổi hoặc cách 5s.
    const deadline = Date.now() + timeoutMs;
    let lastLogAt = 0;
    let lastSnapshot = '';
    while (Date.now() < deadline) {
      if (antiBotBlock) {
        return result('needs_manual', `${antiBotBlock}; cần admin kiểm tra tay`, { noRetry: true });
      }

      bodyText = await page.locator('body').innerText().catch(() => '');
      const currentUrl = page.url();
      title = await page.title().catch(() => '');
      const safeBody = sanitize(bodyText, secrets, 5000);
      const snapshot = `${currentUrl}|${safeBody}`;

      const now = Date.now();
      if (snapshot !== lastSnapshot || now - lastLogAt >= 5000) {
        verifyLog(tag, `Đang chờ | len=${bodyText.length} | url=${currentUrl} | head=${snippet(safeBody, [], 200)} | tail=${snippet(safeBody.slice(-700), [], 500)}`);
        lastSnapshot = snapshot;
        lastLogAt = now;
      }

      if (CHALLENGE_PATTERN.test(bodyText) || CHALLENGE_PATTERN.test(currentUrl)) {
        return result('needs_manual', 'Gặp CAPTCHA/OTP/xác minh thiết bị; cần admin kiểm tra tay');
      }

      if (FAILURE_PATTERN.test(bodyText)) {
        return result('failed', 'Sai thông tin đăng nhập hoặc tài khoản không tồn tại');
      }

      // Rời khỏi trang SSO về redirect_uri (account.garena.com), hoặc có dấu hiệu đã đăng nhập.
      const leftSso = !currentUrl.includes('sso.garena.com');
      if ((leftSso && currentUrl.includes('account.garena.com')) ||
          (leftSso && LOGGED_IN_PATTERN.test(bodyText))) {
        return result('ok', 'Đăng nhập thành công');
      }

      await sleep(500);
    }

    if (antiBotBlock) {
      return result('needs_manual', `${antiBotBlock}; cần admin kiểm tra tay`, { noRetry: true });
    }

    return result('needs_manual', 'Không xác định được kết quả sau thời gian chờ; cần admin kiểm tra tay');
  } catch (error) {
    verifyLog(tag, `LỖI: ${sanitize(error?.message || error, secrets)}`);
    return result('error', sanitize(`Lỗi kiểm tra tự động: ${error?.message || error}`, secrets));
  } finally {
    await context?.close().catch(() => {});
    await browser?.close().catch(() => {});
  }
}

/**
 * Đăng nhập thử 1 tài khoản kho bằng Playwright.
 * Các lượt được xếp hàng nối tiếp (concurrency 1) và giãn cách để tránh bị khoá.
 *
 * @param {Object} account - Document GameAccount (username/password đã mã hoá)
 * @returns {Promise<{status: 'ok'|'failed'|'needs_manual'|'error', reason: string, durationMs: number, checkedAt: Date}>}
 */
export function verifyAccountByBrowser(account) {
  const prefix = account?.code || String(account?._id || 'unknown');
  const run = async () => {
    const waitMs = Math.max(0, lastRunAt + MIN_INTERVAL_MS - Date.now());
    if (waitMs > 0) {
      verifyLog(prefix, `Chờ hàng đợi ${waitMs}ms`);
      await sleep(waitMs);
    }
    lastRunAt = Date.now();
    return runSingleAccountCheck(account);
  };

  const next = verificationQueue.then(run, run);
  verificationQueue = next.catch(() => {});
  return next;
}

let verificationQueue = Promise.resolve();
let lastRunAt = 0;

async function runSingleAccountCheck(account) {
  const startedAt = Date.now();
  const prefix = account?.code || String(account?._id || 'unknown');
  verifyLog(prefix, `BẮT ĐẦU kiểm tra | timeout=${TIMEOUT_MS}ms | headless=${HEADLESS}`);
  const ssoUrl = process.env.GARENA_SSO_LOGIN_URL || DEFAULT_SSO_URL;
  const username = account?.username ? decrypt(account.username) : '';
  const password = account?.password ? decrypt(account.password) : '';
  const secrets = [username, password].filter(Boolean);

  if (!username || !password || username === 'N/A' || password === 'N/A') {
    return {
      status: 'failed',
      reason: 'Tài khoản thiếu username hoặc password để kiểm tra',
      durationMs: Date.now() - startedAt,
      checkedAt: new Date(),
    };
  }

  let lastResult = null;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    lastResult = await attemptLogin({
      username,
      password,
      ssoUrl,
      timeoutMs: TIMEOUT_MS,
      secrets,
      prefix,
      attempt,
    });
    // Chỉ thử lại khi lỗi kỹ thuật; lỗi đăng nhập/challenge/chặn bot/thiếu browser trả về ngay.
    if (lastResult.status !== 'error' || lastResult.noRetry ||
        lastResult.reason === MISSING_BROWSER_MESSAGE) return lastResult;
    verifyLog(prefix, `Thử lại sau 1s (${attempt}/${MAX_ATTEMPTS})...`);
    if (attempt < MAX_ATTEMPTS) await sleep(1000);
  }

  return {
    ...lastResult,
    status: 'needs_manual',
    reason: `${lastResult.reason} (đã thử lại ${MAX_ATTEMPTS} lần; cần admin kiểm tra tay)`,
  };
}
