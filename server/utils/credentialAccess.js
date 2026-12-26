import CredentialAccessLog from '../models/CredentialAccessLog.js';
import User from '../models/User.js';
import { getClientIp, normalizeIp, shortenUserAgent } from './clientIp.js';
import { notifyCredentialAccess } from '../services/telegramBot.js';

/** Ghi audit hàng loạt khi admin mở danh sách có giải mã credentials. */
export function logAdminCredentialViews(req, adminId, items) {
  const list = (items || []).filter((x) => x?.accountId || x?._id);
  if (list.length === 0) return;

  const ip = getClientIp(req);
  const userAgent = shortenUserAgent(req.headers?.['user-agent'] || '');
  const docs = list.map((item) => ({
    accountId: item.accountId || item._id,
    orderId: item.orderId || null,
    adminId,
    action: 'admin_view',
    ip,
    userAgent,
    isNewIp: false,
  }));

  CredentialAccessLog.insertMany(docs, { ordered: false })
    .catch((err) => console.error('[CredentialAccess] admin bulk log failed:', err.message));
}

const MAX_TRUSTED_IPS = 20;

/**
 * IP hiện tại có được coi là "quen" không:
 * - Khớp IP lúc mua (Order.ipAddress), hoặc
 * - Nằm trong User.trustedIps (các IP đã từng đọc credentials hợp lệ).
 *
 * Đơn cũ không có Order.ipAddress và user chưa có trustedIps → lần đọc đầu
 * tiên coi là quen để tránh báo loạn dữ liệu cũ. Không xác định được IP cũng
 * không báo giả.
 */
export function isKnownIp(user, order, ip) {
  const current = normalizeIp(ip).toLowerCase();
  if (!current || current === 'unknown') return true;

  const orderIp = normalizeIp(order?.ipAddress || '').toLowerCase();
  if (orderIp && orderIp === current) return true;

  const trusted = Array.isArray(user?.trustedIps)
    ? user.trustedIps.map((v) => normalizeIp(String(v)).toLowerCase()).filter(Boolean)
    : [];
  if (trusted.length > 0) return trusted.includes(current);

  return !orderIp;
}

/**
 * Ghi một bản ghi đọc credentials. Nếu là IP mới (không phải admin) thì lưu IP
 * vào danh sách IP quen và gửi cảnh báo Telegram (có dedupe ở phía bot).
 * Không bao giờ lưu/gửi username hay mật khẩu.
 */
export async function recordCredentialAccess({
  req,
  user,
  admin = false,
  order = null,
  account,
  action = 'reveal',
}) {
  const ip = getClientIp(req);
  const userAgent = shortenUserAgent(req.headers?.['user-agent'] || '');
  const isNewIp = admin ? false : !isKnownIp(user, order, ip);

  await CredentialAccessLog.create({
    accountId: account?._id || account,
    orderId: order?._id || null,
    userId: admin ? null : (user?._id || null),
    adminId: admin ? (user?._id || null) : null,
    action,
    ip,
    userAgent,
    isNewIp,
  });

  const current = normalizeIp(ip).toLowerCase();
  if (isNewIp && current && current !== 'unknown' && user?._id) {
    try {
      await User.updateOne({ _id: user._id }, { $addToSet: { trustedIps: current } });
      const fresh = await User.findById(user._id).select('trustedIps').lean();
      if (fresh?.trustedIps?.length > MAX_TRUSTED_IPS) {
        await User.updateOne(
          { _id: user._id },
          { $set: { trustedIps: fresh.trustedIps.slice(-MAX_TRUSTED_IPS) } }
        );
      }
    } catch (err) {
      console.error('[CredentialAccess] trustedIps update failed:', err.message);
    }

    notifyCredentialAccess({ user, order, account, action, ip, userAgent })
      .catch((err) => console.error('[CredentialAccess] Telegram notify failed:', err.message));
  }

  return { isNewIp, ip };
}
