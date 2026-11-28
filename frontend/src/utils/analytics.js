/**
 * Tracker lượt truy cập (analytics).
 *
 * Định nghĩa phiên (session):
 *   - Một phiên = một lần mở trình duyệt / tab.
 *   - Phiên hết hạn sau 30 phút không hoạt động → sinh sessionId mới.
 *   - Mỗi phiên chỉ tính 1 lượt trong ngày (server tự dedup theo sessionId).
 *
 * Dữ liệu lưu ở localStorage:
 *   - `pl_visit_session` : { sessionId, lastActive }
 *   - `pl_visit_counted` : { sessionId, date } — phiên + ngày VN đã gửi lượt
 *     truy cập (để không gửi lại). Phải ghi kèm NGÀY vì server dedup theo
 *     (sessionId, date): một phiên kéo dài qua nửa đêm vẫn được tính lại
 *     cho ngày mới.
 *
 * Gửi qua `navigator.sendBeacon` nếu có (đáng tin cậy hơn khi đóng tab),
 * fallback sang `fetch` với `keepalive`.
 */

const SESSION_KEY = 'pl_visit_session';
const COUNTED_KEY = 'pl_visit_counted';

// 30 phút không hoạt động → phiên mới.
const SESSION_TIMEOUT_MS = 30 * 60 * 1000;

// Endpoint visit của server.
// Dùng cùng cách dựng base URL với `utils/api.js`:
//   - dev: gọi qua Vite proxy '/api' (proxy tới production)
//   - prod: gọi thẳng domain của API
const API_BASE_URL = import.meta.env.DEV
  ? '/api'
  : 'https://phamlongfco.online/api';

const VISIT_URL = `${API_BASE_URL}/analytics/visit`;

/**
 * Ngày hiện tại theo giờ Việt Nam, định dạng 'YYYY-MM-DD'.
 * Khớp với `vnDateKey()` ở server (`server/utils/vnTime.js`).
 *
 * Tính bằng cách cộng cứng 7 tiời (VN không có DST) rồi đọc phần ngày theo
 * UTC → không phụ thuộc locale của trình duyệt.
 * @returns {string}
 */
function vnDateKey() {
  const VN_OFFSET_MS = 7 * 60 * 60 * 1000;
  const vn = new Date(Date.now() + VN_OFFSET_MS);
  const y = vn.getUTCFullYear();
  const m = String(vn.getUTCMonth() + 1).padStart(2, '0');
  const d = String(vn.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Sinh sessionId ngẫu nhiên.
 * @returns {string}
 */
function generateSessionId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `s_${crypto.randomUUID()}`;
  }
  return `s_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`;
}

/**
 * Đọc trạng thái phiên hiện tại, tạo mới nếu hết hạn.
 * @returns {{sessionId: string, lastActive: number, isNew: boolean}}
 */
export function getSession() {
  const now = Date.now();
  let stored = null;

  try {
    stored = JSON.parse(localStorage.getItem(SESSION_KEY) || 'null');
  } catch (_) {
    stored = null;
  }

  if (
    stored &&
    typeof stored.sessionId === 'string' &&
    typeof stored.lastActive === 'number' &&
    now - stored.lastActive < SESSION_TIMEOUT_MS
  ) {
    // Phiên còn hiệu lực → cập nhật mốc hoạt động.
    stored.lastActive = now;
    try {
      localStorage.setItem(SESSION_KEY, JSON.stringify(stored));
    } catch (_) {
      /* localStorage bị chặn (private mode) — bỏ qua */
    }
    return { sessionId: stored.sessionId, lastActive: now, isNew: false };
  }

  // Hết hạn hoặc chưa có → phiên mới.
  const sessionId = generateSessionId();
  try {
    localStorage.setItem(SESSION_KEY, JSON.stringify({ sessionId, lastActive: now }));
  } catch (_) {
    /* bỏ qua */
  }
  return { sessionId, lastActive: now, isNew: true };
}

/**
 * Đọc thông tin phiên đã được tính lượt truy cập lần trước.
 * @returns {{sessionId: string|null, date: string|null}}
 */
function getCountedInfo() {
  try {
    const raw = localStorage.getItem(COUNTED_KEY);
    if (!raw) return { sessionId: null, date: null };

    // Định dạng mới: JSON { sessionId, date }.
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed.sessionId === 'string') {
        return {
          sessionId: parsed.sessionId,
          date: typeof parsed.date === 'string' ? parsed.date : null,
        };
      }
    } catch (_) {
      /* không phải JSON → coi như định dạng cũ */
    }

    // Định dạng cũ: chỉ lưu sessionId (không có ngày).
    // Trả về date = null → `trackVisit` sẽ coi là chưa chắc chắn đã tính
    // và gửi lại. Server vẫn dedup theo (sessionId, date) nên không đếm thừa,
    // và sau lần gửi đầu tiên cờ sẽ được ghi lại theo định dạng JSON mới.
    return { sessionId: raw, date: null };
  } catch (_) {
    return { sessionId: null, date: null };
  }
}

/**
 * Đánh dấu phiên đã được gửi lượt truy cập (cho ngày VN hiện tại).
 * @param {string} sessionId
 */
function markCounted(sessionId) {
  try {
    localStorage.setItem(
      COUNTED_KEY,
      JSON.stringify({ sessionId, date: vnDateKey() })
    );
  } catch (_) {
    /* bỏ qua */
  }
}

/**
 * Gửi lượt truy cập lên server (nếu session chưa được tính).
 * @param {Object} [options]
 * @param {boolean} [options.force=false] - Gửi lại dù đã tính (dùng để test)
 * @returns {Promise<boolean>} true nếu đã gửi
 */
export async function trackVisit({ force = false } = {}) {
  // Bỏ qua trang admin (admin dùng app riêng, không cần tính lượt truy cập).
  if (typeof window !== 'undefined' && window.location.pathname.startsWith('/admin')) {
    return false;
  }

  // Môi trường dev: Vite proxy '/api' trỏ thẳng về production → lượt truy cập
  // từ máy dev sẽ làm nhiễu số liệu thật. Mặc định tắt, bật bằng
  // VITE_ANALYTICS_ENABLED=true khi cần kiểm thử.
  const enabledInDev =
    import.meta.env.VITE_ANALYTICS_ENABLED === 'true' ||
    import.meta.env.VITE_ANALYTICS_ENABLED === true;
  if (import.meta.env.DEV && !enabledInDev && !force) {
    return false;
  }

  // Chỉ gửi khi phiên này CHƯA được tính cho ngày hôm nay.
  // Server dedup theo (sessionId, date) → nếu phiên kéo dài qua nửa đêm thì
  // vẫn phải gửi lại cho ngày mới (ngày đã đổi → cờ trong localStorage không
  // còn khớp).
  const { sessionId } = getSession();
  if (!force) {
    const counted = getCountedInfo();
    const sameSession = counted.sessionId === sessionId;
    const sameDay = counted.date === vnDateKey();
    if (sameSession && sameDay) {
      return false;
    }
  }

  const payload = JSON.stringify({ sessionId });

  try {
    // Ưu tiên sendBeacon: request vẫn gửi được khi user đóng tab ngay.
    if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
      const blob = new Blob([payload], { type: 'application/json' });
      const queued = navigator.sendBeacon(VISIT_URL, blob);
      if (queued) {
        markCounted(sessionId);
        return true;
      }
    }
  } catch (_) {
    /* bỏ qua, thử fetch */
  }

  try {
    await fetch(VISIT_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: payload,
      keepalive: true,
      credentials: 'include',
    });
    markCounted(sessionId);
    return true;
  } catch (_) {
    // Lỗi mạng — không ảnh hưởng trải nghiệm người dùng.
    return false;
  }
}

/**
 * Gắn sự kiện hoạt động (click / keydown / scroll / mousemove) để giữ phiên
 * sống. Dùng `{ passive: true }` để không chặn scroll.
 */
function bindActivityTracking() {
  if (typeof window === 'undefined') return () => {};

  let throttleTimer = null;

  const onActivity = () => {
    if (throttleTimer) return;
    throttleTimer = setTimeout(() => {
      throttleTimer = null;
      getSession(); // cập nhật lastActive
      // Nếu đã sang ngày mới (tab mở qua nửa đêm) → gửi lượt truy cập
      // cho ngày mới, vì server dedup theo (sessionId, date).
      trackVisit();
    }, 60_000);
  };

  const events = ['click', 'keydown', 'scroll', 'mousemove', 'touchstart'];
  events.forEach((evt) =>
    window.addEventListener(evt, onActivity, { passive: true })
  );

  return () => {
    events.forEach((evt) => window.removeEventListener(evt, onActivity));
    if (throttleTimer) clearTimeout(throttleTimer);
  };
}

/**
 * Khởi động tracker — gọi 1 lần khi app mount.
 * @returns {Function} hàm dọn dẹp
 */
export function initAnalytics() {
  trackVisit();
  return bindActivityTracking();
}

/**
 * Gọi khi đổi route — chỉ gửi nếu phiên mới (server cũng dedup thêm lần nữa).
 */
export function trackRouteChange() {
  trackVisit();
}

export default {
  initAnalytics,
  trackVisit,
  trackRouteChange,
  getSession,
};
