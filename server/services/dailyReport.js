import DailyStat from '../models/DailyStat.js';
import JobState from '../models/JobState.js';
import { sendTelegramMessage } from './telegramBot.js';
import { vnDateKey, vnTimeParts } from '../utils/vnTime.js';

/**
 * Báo cáo thống kê cuối ngày gửi qua Telegram.
 *
 * Vì dự án chưa dùng thư viện cron, job chạy bằng `setInterval` mỗi 30 giây
 * (giống `services/depositCleanup.js`). Khi đạt 23:59 giờ VN và báo cáo của
 * ngày hôm đó chưa được gửi → gửi.
 *
 * Chống gửi trùng khi restart: dùng collection `jobstates` với key
 * `dailyReport:<YYYY-MM-DD>` (unique). Marker được tạo với trạng thái
 * 'sending' TRƯỚC khi gửi (để 2 tiến trình không gửi đồng thời) và chỉ được
 * chuyển sang 'sent' SAU khi gửi thành công. Nhờ vậy, nếu server crash giữa
 * chừng thì lần chạy sau vẫn gửi lại được thay vì mất vĩnh viễn.
 */

const CHECK_INTERVAL_MS = 30 * 1000; // quét mỗi 30 giây
const REPORT_HOUR = 23;
const REPORT_MINUTE = 59;
// Khung giờ bù (phút đầu của ngày mới) để gửi bù nếu server restart lúc 23:59.
const CATCHUP_MINUTES = 10;

let intervalId = null;
let isRunning = false;

const money = (value) => (Number(value) || 0).toLocaleString('vi-VN');

/**
 * Lấy số liệu của một ngày (giờ VN).
 * @param {string} dateKey - 'YYYY-MM-DD'
 * @returns {Promise<Object>}
 */
export async function getDailyReportData(dateKey) {
  const stat = await DailyStat.findById(dateKey).lean();

  return {
    dateKey,
    visits: stat?.visits || 0,
    ordersCount: stat?.ordersCount || 0,
    revenue: stat?.revenue || 0,
    depositsCount: stat?.depositsCount || 0,
    depositsAmount: stat?.depositsAmount || 0,
    accountsSold: stat?.accountsSold || 0,
  };
}

/**
 * Dựng nội dung message báo cáo (HTML của Telegram).
 * @param {Object} data - Kết quả getDailyReportData
 * @returns {string}
 */
export function formatDailyReport(data) {
  const label = data.dateKey.split('-').reverse().join('/');

  return [
    `📊 <b>BÁO CÁO NGÀY ${label}</b>`,
    '━━━━━━━━━━━━━━━━━━',
    `👁 <b>Lượt truy cập:</b> ${money(data.visits)}`,
    `🛒 <b>Đơn hàng completed:</b> ${money(data.ordersCount)}`,
    `💵 <b>Doanh thu:</b> <b>${money(data.revenue)}đ</b>`,
    `💰 <b>Lượt nạp tiền:</b> ${money(data.depositsCount)} lần`,
    `🏦 <b>Tổng tiền nạp:</b> <b>${money(data.depositsAmount)}đ</b>`,
    `🎮 <b>Tài khoản đã bán:</b> ${money(data.accountsSold)}`,
    '━━━━━━━━━━━━━━━━━━',
  ].join('\n');
}

/**
 * Thời gian tối đa một lần gửi được coi là "đang chạy" (in-flight).
 * Nếu quá thời gian này mà marker vẫn ở trạng thái 'sending' → coi như
 * process đã crash giữa chừng và cho phép gửi lại.
 */
const IN_FLIGHT_TIMEOUT_MS = 2 * 60 * 1000; // 2 phút

/**
 * Thử "chiếm" quyền gửi báo cáo cho một ngày.
 *
 * Dùng collection `jobstates` với key `dailyReport:<YYYY-MM-DD>` (unique):
 *   - meta.status = 'sent'    → đã gửi thành công → bỏ qua.
 *   - meta.status = 'sending' → đang gửi → bỏ qua (tránh gửi trùng), trừ khi
 *                                đã quá thời gian in-flight (nghi do crash).
 *
 * @param {string} jobKey
 * @param {boolean} retryStale - true → gửi lại cả marker 'sending' còn trong
 *                              thời gian in-flight (dùng cho catch-up sau khi
 *                              restart: lần chạy lúc 23:59 có thể đã crash).
 * @returns {Promise<{claimed:boolean, reason?:string}>}
 */
async function claimReportSlot(jobKey, retryStale = false) {
  const existing = await JobState.findOne({ key: jobKey }).lean();

  if (existing) {
    const status = existing.meta?.status;

    // Đã gửi thành công → không gửi lại.
    if (status === 'sent') {
      return { claimed: false, reason: 'already-sent' };
    }

    // Marker kiểu cũ (tạo bởi code trước, không có meta.status): logic cũ
    // tạo marker TRƯỚC khi gửi và xoá nếu gửi lỗi → marker còn tồn tại nghĩa
    // là đã gửi rồi. Coi như 'sent' để không gửi trùng báo cáo cũ.
    if (status === undefined) {
      return { claimed: false, reason: 'already-sent' };
    }

    // Đang gửi (marker 'sending').
    const startedAt = existing.meta?.startedAt
      ? new Date(existing.meta.startedAt).getTime()
      : 0;
    const age = Date.now() - startedAt;

    if (!retryStale && age < IN_FLIGHT_TIMEOUT_MS) {
      return { claimed: false, reason: 'in-progress' };
    }

    // Quá thời gian in-flight (nghi crash) hoặc được yêu cầu thử lại →
    // ghi đè marker thành 'sending' và tiếp tục.
    await JobState.updateOne(
      { key: jobKey },
      {
        $set: {
          meta: {
            status: 'sending',
            startedAt: new Date(),
          },
        },
      }
    );
    return { claimed: true };
  }

  // Chưa có marker → tạo mới (unique key chặn 2 tiến trình cùng lúc).
  try {
    await JobState.create({
      key: jobKey,
      meta: { status: 'sending', startedAt: new Date() },
    });
    return { claimed: true };
  } catch (err) {
    if (err.code === 11000) {
      // Tiến trình khác vừa tạo marker trước → để nó gửi.
      return { claimed: false, reason: 'already-sent' };
    }
    console.error('[dailyReport] JobState create error:', err.message);
    return { claimed: false, reason: 'error' };
  }
}

/**
 * Gửi báo cáo cuối ngày cho một ngày cụ thể.
 *
 * @param {Object} [options]
 * @param {string} [options.dateKey] - Ngày cần báo cáo (mặc định: hôm nay theo giờ VN)
 * @param {boolean} [options.force=false] - Bỏ qua cờ chống gửi trùng (dùng để test)
 * @param {boolean} [options.dryRun=false] - Chỉ trả về message, không gửi Telegram
 * @param {boolean} [options.retryStale=false] - Gửi lại cả marker đang 'sending'
 *                              (dùng cho catch-up sau restart)
 * @returns {Promise<{sent:boolean, skipped?:string, message?:string, data?:Object}>}
 */
export async function sendDailyReport({
  dateKey,
  force = false,
  dryRun = false,
  retryStale = false,
} = {}) {
  const targetDate = dateKey || vnDateKey();
  const jobKey = `dailyReport:${targetDate}`;

  // Chống gửi trùng: chiếm quyền gửi trước (marker 'sending').
  // Marker chỉ được chuyển sang 'sent' SAU khi gửi thành công, nên nếu
  // server crash giữa chừng thì lần chạy sau vẫn gửi lại được.
  if (!force) {
    const claim = await claimReportSlot(jobKey, retryStale);
    if (!claim.claimed) {
      if (claim.reason === 'already-sent') {
        console.log(`[dailyReport] ⏭️  Báo cáo ngày ${targetDate} đã được gửi — bỏ qua.`);
      } else if (claim.reason === 'in-progress') {
        console.log(`[dailyReport] ⏭️  Báo cáo ngày ${targetDate} đang được gửi — bỏ qua.`);
      }
      return { sent: false, skipped: claim.reason };
    }
  }

  const data = await getDailyReportData(targetDate);
  const message = formatDailyReport(data);

  if (dryRun) {
    console.log(`[dailyReport] DRY RUN — nội dung báo cáo ngày ${targetDate}:\n${message}`);
    // Dry run không đánh dấu 'sent' → vẫn gửi thật được sau đó.
    if (!force) {
      await JobState.deleteOne({ key: jobKey }).catch(() => {});
    }
    return { sent: false, message, data };
  }

  const ok = await sendTelegramMessage(message);

  if (ok) {
    // Đánh dấu ĐÃ GỬI — chỉ ghi sau khi gửi thành công.
    // Với `force` (gửi thử) thì KHÔNG ghi marker, để báo cáo chính thức lúc
    // 23:59 vẫn được gửi bình thường.
    if (!force) {
      await JobState.updateOne(
        { key: jobKey },
        {
          $set: {
            meta: {
              status: 'sent',
              sentAt: new Date(),
            },
          },
        },
        { upsert: true }
      ).catch((err) =>
        console.error('[dailyReport] JobState update error:', err.message)
      );
    }

    console.log(`✅ [dailyReport] Đã gửi báo cáo ngày ${targetDate} qua Telegram.`);
  } else {
    console.warn(`⚠️ [dailyReport] Không gửi được báo cáo ngày ${targetDate} (bot chưa cấu hình?).`);
    // Xoá marker để lần chạy sau có thể gửi lại (nếu bot chưa cấu hình).
    if (!force) {
      await JobState.deleteOne({ key: jobKey }).catch(() => {});
    }
  }

  return { sent: ok, message, data };
}

/**
 * Kiểm tra điều kiện tới giờ gửi báo cáo + chạy job một lần.
 *
 * - Bình thường: gửi lúc 23:59 giờ VN cho ngày đang diễn ra.
 * - Bù (catch-up): nếu server restart sau 00:00 mà báo cáo của hôm qua chưa
 *   được gửi → gửi bù trong 10 phút đầu của ngày mới.
 *
 * @returns {Promise<void>}
 */
export async function runDailyReportCheck() {
  if (isRunning) return;
  isRunning = true;

  try {
    const { hour, minute } = vnTimeParts();

    if (hour === REPORT_HOUR && minute === REPORT_MINUTE) {
      await sendDailyReport();
      return;
    }

    // Catch-up: 00:00 → 00:09 VN, gửi bù báo cáo của hôm qua nếu chưa gửi.
    // `retryStale: true` → nếu lần chạy lúc 23:59 hôm qua đã tạo marker
    // 'sending' nhưng crash trước khi gửi xong, lần này vẫn gửi lại được.
    if (hour === 0 && minute < CATCHUP_MINUTES) {
      const yesterday = vnDateKey(new Date(Date.now() - 24 * 60 * 60 * 1000));
      await sendDailyReport({ dateKey: yesterday, retryStale: true });
    }
  } catch (err) {
    console.error('[dailyReport] check error:', err.message);
  } finally {
    isRunning = false;
  }
}

/**
 * Khởi động job báo cáo cuối ngày. Idempotent.
 */
export function startDailyReport() {
  if (intervalId) {
    console.log('[dailyReport] already running');
    return;
  }

  setTimeout(() => {
    runDailyReportCheck().catch((err) =>
      console.error('[dailyReport] initial run error:', err.message)
    );
  }, 10_000);

  intervalId = setInterval(() => {
    runDailyReportCheck().catch((err) =>
      console.error('[dailyReport] interval error:', err.message)
    );
  }, CHECK_INTERVAL_MS);

  console.log(
    `✅ dailyReport job started (send at ${REPORT_HOUR}:${String(REPORT_MINUTE).padStart(2, '0')} VN, interval=${CHECK_INTERVAL_MS / 1000}s)`
  );
}

/**
 * Dừng job (dùng khi shutdown / test).
 */
export function stopDailyReport() {
  if (!intervalId) return;
  clearInterval(intervalId);
  intervalId = null;
  console.log('🛑 dailyReport job stopped');
}

export function isDailyReportRunning() {
  return intervalId !== null;
}

export const DAILY_REPORT_CONFIG = {
  CHECK_INTERVAL_MS,
  REPORT_HOUR,
  REPORT_MINUTE,
  CATCHUP_MINUTES,
};
