import AdminAccessLog from '../models/AdminAccessLog.js';
import { getClientIp } from '../utils/clientIp.js';

// Đọc log chính endpoint đó thì không ghi thêm một log mới (tránh đệ quy).
const SKIP_PATHS = new Set([
  '/api/health',
  '/api/admin/admins/access-logs',
]);

// Chỉ lưu tên field, không lưu giá trị. Đưa về chữ thường để so sánh với
// `key.toLowerCase()` (nếu không thì `oldPassword` sẽ không khớp).
const SENSITIVE_KEYS = new Set([
  'password',
  'oldpassword',
  'newpassword',
  'token',
  'secret',
  'key',
  'authorization',
  'otp',
  'code',
  'cardcode',
]);

function sanitizeBodyKeys(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return [];
  return Object.keys(body).filter((key) => !SENSITIVE_KEYS.has(key.toLowerCase()));
}

function getPathname(req) {
  return String(req?.originalUrl || req?.url || '').split('?')[0];
}

/**
 * Ghi một bản ghi truy cập admin sau khi response kết thúc.
 *
 * Hàm này được gọi trực tiếp từ `adminAuth` (nơi đã có `req.user`) và từ các
 * route đăng nhập admin, thay vì mount như middleware sau router — cách cũ
 * không bao giờ chạy vì router đã xử lý request trước đó.
 *
 * @param {import('express').Request} req
 * @param {import('express').Response} res
 * @param {Object} options
 * @param {'request'|'login_success'|'access_blocked'|'ip_verification_sent'|'ip_approved'} [options.eventType]
 * @param {string|import('mongoose').Types.ObjectId} [options.adminId]
 * @param {string} [options.adminUsername]
 * @param {string} [options.reason]
 * @param {string} [options.ip]
 */
export function recordAdminAccess(req, res, {
  eventType = 'request',
  adminId = null,
  adminUsername = 'unknown',
  reason = '',
  ip,
} = {}) {
  if (!req || !res || req.__adminAccessLogged) return;
  if (SKIP_PATHS.has(getPathname(req))) return;

  // Mỗi request chỉ được ghi một lần dù nhiều chỗ cùng gọi hàm này.
  req.__adminAccessLogged = true;

  const startedAt = Date.now();
  const logEntry = {
    adminId: adminId || null,
    adminUsername: adminUsername || 'unknown',
    eventType,
    reason: reason ? String(reason).slice(0, 500) : '',
    method: req.method || 'GET',
    path: String(req.originalUrl || req.url || ''),
    ip: ip || getClientIp(req),
    userAgent: req.headers?.['user-agent'] || '',
    params: Object.keys(req.params || {}).length > 0 ? req.params : null,
    bodyKeys: sanitizeBodyKeys(req.body),
    statusCode: null,
    responseTime: null,
  };

  res.once('finish', () => {
    logEntry.statusCode = res.statusCode;
    logEntry.responseTime = Date.now() - startedAt;

    // Fire-and-forget — không làm chậm response.
    AdminAccessLog.create(logEntry).catch((err) => {
      console.error('[AdminAccessLog] Failed to write log:', err.message);
    });
  });
}

export default recordAdminAccess;
