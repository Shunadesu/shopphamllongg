import jwt from 'jsonwebtoken';
import User from '../models/User.js';
import { recordAdminAccess } from './adminAccessLog.js';
import { getClientIp } from '../utils/clientIp.js';
import { checkAdminIpAccess } from '../utils/ipAccess.js';
import { notifyAdminAccess } from '../services/telegramBot.js';

export const auth = async (req, res, next) => {
  try {
    const token = req.header('Authorization')?.replace('Bearer ', '');

    if (!token) {
      return res.status(401).json({ message: 'Vui lòng đăng nhập' });
    }

    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    const user = await User.findById(decoded.id);

    if (!user) {
      return res.status(401).json({ message: 'User không tồn tại' });
    }

    if (!user.isActive) {
      return res.status(401).json({ message: 'Tài khoản đã bị khóa' });
    }

    // Revoke tức thời (đăng xuất mọi thiết bị / phát hiện lạm dụng refresh)
    // có hiệu lực ngay cả khi access JWT chưa hết hạn.
    if (decoded.tokenVersion !== undefined && decoded.tokenVersion !== user.tokenVersion) {
      return res.status(401).json({ message: 'Phiên đăng nhập đã bị thu hồi' });
    }

    req.user = user;
    next();
  } catch (error) {
    res.status(401).json({ message: 'Token không hợp lệ' });
  }
};

export const adminAuth = async (req, res, next) => {
  try {
    const token = req.header('Authorization')?.replace('Bearer ', '');

    if (!token) {
      return res.status(401).json({ message: 'Vui lòng đăng nhập' });
    }

    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    const user = await User.findById(decoded.id);

    if (!user) {
      return res.status(401).json({ message: 'User không tồn tại' });
    }

    if (!user.isActive) {
      return res.status(401).json({ message: 'Tài khoản đã bị khóa' });
    }

    if (user.role !== 'admin') {
      return res.status(403).json({ message: 'Bạn không có quyền truy cập' });
    }

    const ip = getClientIp(req);
    const ipCheck = checkAdminIpAccess(user, ip);

    if (!ipCheck.allowed) {
      recordAdminAccess(req, res, {
        eventType: 'access_blocked',
        adminId: user._id,
        adminUsername: user.username,
        reason: ipCheck.reason,
        ip,
      });
      notifyAdminAccess({
        user,
        ip,
        eventType: 'access_blocked',
        reason: ipCheck.reason,
      }).catch((err) => console.error('[AdminAccess] Telegram notify failed:', err.message));

      return res.status(403).json({ message: ipCheck.reason });
    }

    req.user = user;

    // Ghi log tại đây — lúc này đã có admin đúng sau khi verify JWT.
    recordAdminAccess(req, res, {
      eventType: 'request',
      adminId: user._id,
      adminUsername: user.username,
      ip,
    });

    next();
  } catch (error) {
    res.status(401).json({ message: 'Unauthorized' });
  }
};
