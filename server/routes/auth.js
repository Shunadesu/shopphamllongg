import express from 'express';
import jwt from 'jsonwebtoken';
import { isIP } from 'node:net';
import User from '../models/User.js';
import SiteSetting from '../models/SiteSetting.js';
import { auth } from '../middleware/auth.js';
import { recordAdminAccess } from '../middleware/adminAccessLog.js';
import { getClientIp, normalizeIp, shortenUserAgent } from '../utils/clientIp.js';
import { checkAdminIpAccess, MAX_ALLOWED_IPS } from '../utils/ipAccess.js';
import { notifyAdminAccess } from '../services/telegramBot.js';
import { generateOTP, verifyOTP, getResendCooldown } from '../services/otpService.js';
import { sendOtpEmail } from '../services/emailSender.js';
import {
  ACCESS_TOKEN_EXPIRE,
  hashRefreshToken,
  issueRefreshSession,
  rotateRefreshSession,
} from '../utils/refreshToken.js';

const router = express.Router();

// Helper: tạo access JWT (ngắn hạn, gắn tokenVersion để revoke tức thời)
const generateToken = (user) => {
  return jwt.sign({ id: user._id, tokenVersion: user.tokenVersion || 0 }, process.env.JWT_SECRET, {
    expiresIn: ACCESS_TOKEN_EXPIRE
  });
};

const sessionMeta = (req) => ({
  deviceId: String(req.body?.deviceId || req.headers?.['x-device-id'] || '').slice(0, 100),
  ip: getClientIp(req),
  userAgent: req.headers?.['user-agent'] || '',
});

// Helper: trả về thông tin user an toàn (không có password)
const safeUser = (user) => ({
  _id: user._id,
  username: user.username,
  fullName: user.fullName,
  phone: user.phone,
  balance: user.balance,
  role: user.role,
  isActive: user.isActive,
  createdAt: user.createdAt
});

// Ghi một lần đăng nhập admin thành công: log, cập nhật lastLogin và báo Telegram.
const markAdminLoginSuccess = async (req, res, user, ip) => {
  recordAdminAccess(req, res, {
    eventType: 'login_success',
    adminId: user._id,
    adminUsername: user.username,
    ip,
  });

  try {
    await User.updateOne(
      { _id: user._id },
      { $set: { lastLogin: new Date(), lastLoginIp: ip } }
    );
  } catch (err) {
    console.error('[AdminAccess] Failed to update lastLogin:', err.message);
  }

  notifyAdminAccess({ user, ip, eventType: 'login_success' })
    .catch((err) => console.error('[AdminAccess] Telegram notify failed:', err.message));
};

// IP lạ đã xác minh đúng OTP qua email: tự động thêm IP vào allowedIps.
// Dùng $addToSet để tránh nhân bản khi có nhiều request đồng thời.
const approveNewAdminIp = async (user, ip) => {
  const currentIps = Array.isArray(user.allowedIps)
    ? user.allowedIps.map((v) => normalizeIp(String(v).trim()).toLowerCase()).filter(Boolean)
    : [];

  if (currentIps.includes(ip)) return { ok: true, allowedIps: currentIps };

  if (currentIps.length >= MAX_ALLOWED_IPS) {
    return {
      ok: false,
      reason: `Danh sách IP được phép đã đầy (tối đa ${MAX_ALLOWED_IPS} IP). Vui lòng xóa một IP cũ trước khi duyệt IP mới.`,
    };
  }

  await User.updateOne({ _id: user._id }, { $addToSet: { allowedIps: ip } });
  return { ok: true, allowedIps: [...currentIps, ip] };
};

// IP không nằm trong danh sách cho phép: ghi log + báo Telegram (có dedupe).
const blockAdminAccess = (req, res, user, ip, ipCheck) => {
  recordAdminAccess(req, res, {
    eventType: 'access_blocked',
    adminId: user?._id || null,
    adminUsername: user?.username || 'unknown',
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
};

// POST /api/auth/register - Đăng ký tài khoản mới
router.post('/register', async (req, res) => {
  try {
    const { username, password, fullName, phone } = req.body;

    console.log(`[REGISTER] Attempt: username="${username}", fullName="${fullName}"`);

    // Validate cơ bản
    if (!username || !password || !fullName) {
      console.log('[REGISTER] Validation failed: missing required fields');
      return res.status(400).json({ message: 'Vui lòng điền đầy đủ thông tin' });
    }

    // Kiểm tra username đã tồn tại
    const normalizedUsername = username.toLowerCase().trim();
    console.log(`[REGISTER] Checking if username exists: "${normalizedUsername}"`);
    
    const existingUser = await User.findOne({ username: normalizedUsername });
    if (existingUser) {
      console.log(`[REGISTER] Username already exists: "${normalizedUsername}" (id: ${existingUser._id})`);
      return res.status(400).json({ message: 'Tên đăng nhập đã được sử dụng' });
    }

    console.log(`[REGISTER] Username available, creating user...`);

    // Tạo user (pre-save hook sẽ hash password)
    const user = await User.create({
      username: normalizedUsername,
      password,
      fullName: fullName.trim(),
      phone: phone || ''
    });

    console.log(`[REGISTER] User created successfully: id=${user._id}, username="${user.username}"`);

    const token = generateToken(user);
    const { refreshToken } = await issueRefreshSession(user, sessionMeta(req));

    res.status(201).json({
      message: 'Đăng ký thành công',
      token,
      refreshToken,
      user: safeUser(user)
    });
  } catch (error) {
    console.error('[REGISTER] Error:', error);
    console.error('[REGISTER] Error details:', {
      code: error.code,
      codeName: error.codeName,
      message: error.message,
      keyPattern: error.keyPattern,
      keyValue: error.keyValue
    });
    
    if (error.code === 11000) {
      const field = Object.keys(error.keyPattern || {})[0];
      const value = error.keyValue ? error.keyValue[field] : 'unknown';
      console.error(`[REGISTER] Duplicate key error: field="${field}", value="${value}"`);
      return res.status(400).json({ message: 'Tên đăng nhập đã được sử dụng' });
    }
    if (error.name === 'ValidationError') {
      console.error('[REGISTER] Validation error:', error.message);
      return res.status(400).json({ message: error.message });
    }
    res.status(500).json({ message: 'Lỗi server', error: error.message });
  }
});

// POST /api/auth/login - Đăng nhập
router.post('/login', async (req, res) => {
  try {
    const { username, password } = req.body;

    if (!username || !password) {
      return res.status(400).json({ message: 'Vui lòng nhập tên đăng nhập và mật khẩu' });
    }

    const user = await User.findOne({ username: username.toLowerCase().trim() });
    if (!user) {
      return res.status(401).json({ message: 'Tên đăng nhập hoặc mật khẩu không đúng' });
    }

    if (!user.isActive) {
      return res.status(401).json({ message: 'Tài khoản đã bị khóa' });
    }

    const isPasswordValid = await user.matchPassword(password);
    if (!isPasswordValid) {
      return res.status(401).json({ message: 'Tên đăng nhập hoặc mật khẩu không đúng' });
    }

    // Admin cũng có thể dùng form đăng nhập thường → áp cùng chính sách IP.
    if (user.role === 'admin') {
      const ip = getClientIp(req);
      const ipCheck = checkAdminIpAccess(user, ip);
      if (!ipCheck.allowed) return blockAdminAccess(req, res, user, ip, ipCheck);
      await markAdminLoginSuccess(req, res, user, ip);
    }

    const token = generateToken(user);
    // Admin dùng luồng OTP/IP riêng → không cấp refresh session cho admin.
    let refreshToken = undefined;
    if (user.role !== 'admin') {
      ({ refreshToken } = await issueRefreshSession(user, sessionMeta(req)));
    }

    res.json({
      message: 'Đăng nhập thành công',
      token,
      ...(refreshToken && { refreshToken }),
      user: safeUser(user)
    });
  } catch (error) {
    console.error('Login error:', error);
    res.status(500).json({ message: 'Lỗi server', error: error.message });
  }
});

// GET /api/auth/me - Lấy thông tin user hiện tại
router.get('/me', auth, async (req, res) => {
  try {
    res.json(safeUser(req.user));
  } catch (error) {
    console.error('Get me error:', error);
    res.status(500).json({ message: 'Lỗi server', error: error.message });
  }
});

// POST /api/auth/refresh — xoay vòng refresh token, cấp access JWT mới
router.post('/refresh', async (req, res) => {
  try {
    const { refreshToken, deviceId } = req.body || {};
    const result = await rotateRefreshSession({
      token: refreshToken,
      deviceId: String(deviceId || req.headers?.['x-device-id'] || '').slice(0, 100),
      ip: getClientIp(req),
      userAgent: req.headers?.['user-agent'] || '',
    });

    if (!result.ok) {
      if (result.reason === 'reuse_detected') {
        return res.status(401).json({ message: 'Phát hiện phiên đăng nhập bất thường. Vui lòng đăng nhập lại trên mọi thiết bị.' });
      }
      return res.status(401).json({ message: 'Phiên đăng nhập đã hết hạn, vui lòng đăng nhập lại' });
    }

    if (!result.user.isActive) {
      return res.status(401).json({ message: 'Tài khoản đã bị khóa' });
    }

    res.json({
      token: generateToken(result.user),
      refreshToken: result.refreshToken,
      user: safeUser(result.user)
    });
  } catch (error) {
    console.error('[Auth] Refresh error:', error);
    res.status(500).json({ message: 'Lỗi server', error: error.message });
  }
});

// POST /api/auth/logout — thu hồi session hiện tại
router.post('/logout', auth, async (req, res) => {
  try {
    const { refreshToken } = req.body || {};
    if (refreshToken) {
      await User.updateOne(
        { _id: req.user._id, 'sessions.tokenHash': hashRefreshToken(refreshToken) },
        { $set: { 'sessions.$.revokedAt': new Date() } }
      );
    }
    res.json({ message: 'Đã đăng xuất' });
  } catch (error) {
    console.error('[Auth] Logout error:', error);
    res.status(500).json({ message: 'Lỗi server', error: error.message });
  }
});

// POST /api/auth/logout-all — đăng xuất mọi thiết bị (revoke tức thời qua tokenVersion)
router.post('/logout-all', auth, async (req, res) => {
  try {
    await User.updateOne(
      { _id: req.user._id },
      { $set: { 'sessions.$[].revokedAt': new Date() }, $inc: { tokenVersion: 1 } }
    );
    res.json({ message: 'Đã đăng xuất trên mọi thiết bị' });
  } catch (error) {
    console.error('[Auth] Logout-all error:', error);
    res.status(500).json({ message: 'Lỗi server', error: error.message });
  }
});

// GET /api/auth/sessions — danh sách thiết bị đang đăng nhập
router.get('/sessions', auth, async (req, res) => {
  try {
    const user = await User.findById(req.user._id).select('sessions').lean();
    const now = Date.now();
    const sessions = (user?.sessions || [])
      .filter((s) => !s.revokedAt && new Date(s.expiresAt).getTime() > now)
      .sort((a, b) => new Date(b.lastUsedAt) - new Date(a.lastUsedAt))
      .map((s) => ({
        deviceId: s.deviceId || '',
        ip: s.ip || '',
        userAgent: s.userAgent || '',
        createdAt: s.createdAt,
        lastUsedAt: s.lastUsedAt,
        expiresAt: s.expiresAt,
      }));
    res.json({ sessions, currentDeviceId: String(req.headers?.['x-device-id'] || req.body?.deviceId || '') });
  } catch (error) {
    console.error('[Auth] Get sessions error:', error);
    res.status(500).json({ message: 'Lỗi server', error: error.message });
  }
});

// GET /api/auth/admin/otp-status - Cho Login page biết OTP có đang bật không
// Public (không cần auth) — chỉ trả boolean, không leak data nhạy cảm
router.get('/admin/otp-status', async (req, res) => {
  try {
    const setting = await SiteSetting.findOne({ key: 'admin_otp_enabled' });
    const enabled = !setting || setting.value !== 'false';
    res.json({ enabled });
  } catch (error) {
    console.error('[OTP-STATUS] Error:', error);
    res.json({ enabled: true });
  }
});

// ==================== ADMIN OTP AUTH ====================

// Email nhận OTP — cố định cho admin
const ADMIN_EMAIL = process.env.ADMIN_EMAIL || 'phamlongfco2623@gmail.com';

// POST /api/auth/admin/send-otp — Gửi OTP đến email admin cố định
router.post('/admin/send-otp', async (req, res) => {
  try {
    const { username, password } = req.body;

    if (!username || !password) {
      return res.status(400).json({ message: 'Vui lòng nhập tên đăng nhập và mật khẩu' });
    }

    const normalizedUsername = username.toLowerCase().trim();

    // Kiểm tra admin tồn tại và xác thực password
    const user = await User.findOne({ username: normalizedUsername, role: 'admin' });
    if (!user) {
      return res.status(401).json({ message: 'Tên đăng nhập hoặc mật khẩu không đúng' });
    }

    if (!user.isActive) {
      return res.status(401).json({ message: 'Tài khoản đã bị khóa' });
    }

    // Xác thực password trước khi gửi OTP
    const isPasswordValid = await user.matchPassword(password);
    if (!isPasswordValid) {
      return res.status(401).json({ message: 'Tên đăng nhập hoặc mật khẩu không đúng' });
    }

    const ip = getClientIp(req);
    const ipCheck = checkAdminIpAccess(user, ip);
    const ipApprovalRequired = !ipCheck.allowed;

    // ── DEV BYPASS: nếu admin_otp_enabled=false thì trả token luôn ──
    // Khi IP chưa được phép, không bỏ qua OTP: phải xác minh qua email mới được thêm IP.
    const otpSetting = await SiteSetting.findOne({ key: 'admin_otp_enabled' });
    const otpBypassed = otpSetting && otpSetting.value === 'false';

    if (otpBypassed) {
      if (ipApprovalRequired) return blockAdminAccess(req, res, user, ip, ipCheck);
      await markAdminLoginSuccess(req, res, user, ip);
      const token = generateToken(user);
      console.log(`[AUTH] ⚙️ OTP bypassed for admin ${normalizedUsername} (admin_otp_enabled=false)`);
      return res.json({
        message: 'Đăng nhập thành công (OTP bypassed for dev).',
        token,
        user: safeUser(user),
        bypassed: true,
      });
    }

    // IP không xác định được / không hợp lệ thì không thể lưu vào allowedIps → chặn như cũ.
    if (ipApprovalRequired && !isIP(ipCheck.ip)) {
      return blockAdminAccess(req, res, user, ip, ipCheck);
    }

    // Check resend cooldown
    const { canResend, waitSeconds } = getResendCooldown(normalizedUsername);
    if (!canResend) {
      return res.status(429).json({
        message: `Vui lòng đợi ${waitSeconds} giây trước khi gửi lại mã.`,
        waitSeconds,
      });
    }

    // Generate OTP — gắn IP đã yêu cầu để mã chỉ duyệt được chính IP này
    const { otp, expiresAt } = generateOTP(normalizedUsername, ipCheck.ip);

    // Gửi email qua EmailJS đến email admin cố định
    console.log(`\n[AUTH] 🔐 Bắt đầu gửi OTP cho admin: ${normalizedUsername}`);
    console.log(`[AUTH] 📧 Email đích: ${ADMIN_EMAIL}`);
    console.log(`[AUTH] 🔢 OTP: ${otp} (expires in 5 minutes)`);
    
    try {
      await sendOtpEmail(ADMIN_EMAIL, normalizedUsername, otp, 5);
      console.log(`[AUTH] ✅ Email OTP đã được gửi thành công`);
    } catch (emailError) {
      console.error(`[AUTH] ❌ GỬI EMAIL THẤT BẠI!`);
      console.error(`[AUTH] Error message: ${emailError.message}`);
      console.error(`[AUTH] Error stack:`, emailError.stack);
      
      // Log OTP vào console khi email fail (để test)
      console.log(`\n╔═══════════════════════════════════════╗`);
      console.log(`║  ⚠️  FALLBACK OTP (Email gửi thất bại) ║`);
      console.log(`╠═══════════════════════════════════════╣`);
      console.log(`║  Username: ${normalizedUsername.padEnd(25)} ║`);
      console.log(`║  OTP Code: ${otp.padEnd(25)} ║`);
      console.log(`║  Expires:  5 minutes ${' '.repeat(14)}║`);
      console.log(`╚═══════════════════════════════════════╝\n`);
      
      // Vẫn trả lỗi để user biết email không gửi được
      return res.status(500).json({ 
        message: 'Không thể gửi email OTP. Vui lòng kiểm tra cấu hình EmailJS hoặc xem console log để lấy OTP.',
        error: emailError.message 
      });
    }

    // IP lạ: đã gửi OTP qua email → ghi log + báo Telegram để admin biết.
    // IP chỉ được thêm vào allowedIps sau khi nhập đúng OTP ở /admin/verify-otp.
    if (ipApprovalRequired) {
      console.log(`[AUTH] ⚠️ IP lạ ${ipCheck.ip} cho admin ${normalizedUsername} — đã gửi OTP để xác minh`);
      recordAdminAccess(req, res, {
        eventType: 'ip_verification_sent',
        adminId: user._id,
        adminUsername: user.username,
        reason: ipCheck.reason,
        ip: ipCheck.ip,
      });
      notifyAdminAccess({
        user,
        ip: ipCheck.ip,
        eventType: 'ip_verification_sent',
        reason: ipCheck.reason,
      }).catch((err) => console.error('[AdminAccess] Telegram notify failed:', err.message));
    }

    res.json({
      message: ipApprovalRequired
        ? `Mã OTP đã được gửi. Nhập đúng mã để tự động thêm IP ${ipCheck.ip} vào danh sách được phép.`
        : 'Mã OTP đã được gửi đến phamlongfco2623@gmail.com.',
      expiresInSeconds: Math.floor((expiresAt - Date.now()) / 1000),
      ipApprovalRequired,
      pendingIp: ipApprovalRequired ? ipCheck.ip : undefined,
    });
  } catch (error) {
    if (error.status === 429) {
      return res.status(429).json({ message: error.message });
    }
    console.error('[OTP] Send OTP error:', error);
    res.status(500).json({ message: 'Lỗi server khi gửi OTP', error: error.message });
  }
});

// POST /api/auth/admin/verify-otp — Xác minh OTP và trả JWT
router.post('/admin/verify-otp', async (req, res) => {
  try {
    const { username, otp } = req.body;

    if (!username || !otp) {
      return res.status(400).json({ message: 'Vui lòng nhập tên đăng nhập và mã OTP' });
    }

    const normalizedUsername = username.toLowerCase().trim();

    // Verify OTP (kèm IP đã yêu cầu mã để tránh dùng mã ở IP khác)
    const { valid, reason, ip: otpIp } = verifyOTP(normalizedUsername, otp);

    if (!valid) {
      return res.status(401).json({ message: reason });
    }

    // Fetch user after OTP validated
    const user = await User.findOne({ username: normalizedUsername, role: 'admin' });

    if (!user) {
      return res.status(401).json({ message: 'Tài khoản admin không tồn tại.' });
    }

    if (!user.isActive) {
      return res.status(401).json({ message: 'Tài khoản đã bị khóa.' });
    }

    const ip = getClientIp(req);
    const ipCheck = checkAdminIpAccess(user, ip);
    let ipApproved = false;

    if (!ipCheck.allowed) {
      // Mã OTP chỉ được dùng để duyệt chính IP đã yêu cầu gửi mã.
      if (!isIP(ipCheck.ip) || !otpIp || otpIp !== ipCheck.ip) {
        return blockAdminAccess(req, res, user, ip, {
          ...ipCheck,
          reason: 'Mã OTP không khớp với IP đã yêu cầu. Vui lòng gửi lại mã từ IP hiện tại.',
        });
      }

      const approval = await approveNewAdminIp(user, ipCheck.ip);
      if (!approval.ok) {
        return blockAdminAccess(req, res, user, ip, { ...ipCheck, reason: approval.reason });
      }

      ipApproved = true;
      console.log(`[Admin OTP] ✅ Đã tự động thêm IP ${ipCheck.ip} vào allowedIps của ${normalizedUsername}`);
      recordAdminAccess(req, res, {
        eventType: 'ip_approved',
        adminId: user._id,
        adminUsername: user.username,
        reason: `IP ${ipCheck.ip} được tự động thêm vào danh sách cho phép sau khi xác minh OTP qua email.`,
        ip: ipCheck.ip,
      });
      notifyAdminAccess({
        user,
        ip: ipCheck.ip,
        eventType: 'ip_approved',
        reason: 'Đã xác minh mã OTP qua email, tự động thêm IP vào danh sách cho phép.',
      }).catch((err) => console.error('[AdminAccess] Telegram notify failed:', err.message));
    }

    await markAdminLoginSuccess(req, res, user, ipCheck.ip);

    // Generate JWT
    const token = generateToken(user);

    console.log(`[Admin OTP] ✅ ${normalizedUsername} logged in successfully`);

    res.json({
      message: ipApproved
        ? `Đăng nhập thành công! IP ${ipCheck.ip} đã được thêm vào danh sách IP được phép.`
        : 'Đăng nhập thành công!',
      token,
      user: safeUser(user),
      ipApproved,
      approvedIp: ipApproved ? ipCheck.ip : undefined,
    });
  } catch (error) {
    console.error('Verify OTP error:', error);
    res.status(500).json({ message: 'Lỗi server khi xác minh OTP', error: error.message });
  }
});

export default router;
