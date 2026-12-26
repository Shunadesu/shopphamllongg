import crypto from 'crypto';
import User from '../models/User.js';
import { shortenUserAgent } from './clientIp.js';

export const ACCESS_TOKEN_EXPIRE = process.env.JWT_ACCESS_EXPIRE || '1d';
export const REFRESH_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_ACTIVE_SESSIONS = 10;

export const hashRefreshToken = (token) =>
  crypto.createHash('sha256').update(String(token)).digest('hex');

export const generateRefreshToken = () => crypto.randomBytes(32).toString('hex');

/** Tạo session mới, trả refresh token plaintext (chỉ lưu hash vào DB). */
export async function issueRefreshSession(user, { deviceId = '', ip = '', userAgent = '' } = {}) {
  const refreshToken = generateRefreshToken();
  const session = {
    tokenHash: hashRefreshToken(refreshToken),
    deviceId: String(deviceId || '').slice(0, 100),
    ip: String(ip || '').slice(0, 100),
    userAgent: shortenUserAgent(userAgent),
    createdAt: new Date(),
    lastUsedAt: new Date(),
    expiresAt: new Date(Date.now() + REFRESH_TTL_MS),
    revokedAt: null,
  };

  await User.updateOne({ _id: user._id }, { $push: { sessions: session } });

  // Giới hạn số session đang hoạt động / chưa hết hạn.
  const fresh = await User.findById(user._id).select('sessions').lean();
  const now = Date.now();
  const alive = (fresh?.sessions || []).filter((s) => !s.revokedAt && new Date(s.expiresAt).getTime() > now);
  if (alive.length > MAX_ACTIVE_SESSIONS) {
    const dropIds = alive
      .sort((a, b) => new Date(a.lastUsedAt) - new Date(b.lastUsedAt))
      .slice(0, alive.length - MAX_ACTIVE_SESSIONS)
      .map((s) => s._id);
    await User.updateOne({ _id: user._id }, { $pull: { sessions: { _id: { $in: dropIds } } } });
  }

  return { refreshToken, session };
}

/**
 * Xoay vòng refresh token: revoke token cũ, cấp cặp mới.
 * Nếu token cũ đã bị revoke nhưng vẫn còn hạn → nghi ngờ bị đánh cắp,
 * revoke toàn bộ session + tăng tokenVersion (đăng xuất mọi thiết bị).
 */
export async function rotateRefreshSession({ token, deviceId, ip, userAgent }) {
  if (!token || typeof token !== 'string') return { ok: false, reason: 'invalid' };

  const user = await User.findOne({ 'sessions.tokenHash': hashRefreshToken(token) });
  if (!user) return { ok: false, reason: 'invalid' };

  const session = user.sessions.find((s) => s.tokenHash === hashRefreshToken(token));
  if (!session) return { ok: false, reason: 'invalid' };

  if (session.revokedAt) {
    // Phát hiện dùng lại refresh token đã xoay vòng → thu hồi mọi thiết bị.
    await User.updateOne(
      { _id: user._id },
      { $set: { 'sessions.$[].revokedAt': new Date() }, $inc: { tokenVersion: 1 } }
    ).catch((err) => console.error('[Refresh] revoke-all failed:', err.message));
    return { ok: false, reason: 'reuse_detected', user };
  }

  if (new Date(session.expiresAt).getTime() <= Date.now()) {
    return { ok: false, reason: 'expired' };
  }

  await User.updateOne(
    { _id: user._id, 'sessions.tokenHash': session.tokenHash },
    {
      $set: {
        'sessions.$.revokedAt': new Date(),
        'sessions.$.lastUsedAt': new Date(),
      },
    }
  );

  const { refreshToken } = await issueRefreshSession(user, { deviceId, ip, userAgent });
  return { ok: true, user, refreshToken };
}
