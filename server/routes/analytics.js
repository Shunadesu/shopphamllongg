import express from 'express';
import VisitSession from '../models/VisitSession.js';
import { recordStat } from '../services/dailyStats.js';
import { vnDateKey } from '../utils/vnTime.js';
import { generalLimiter } from '../middleware/rateLimiter.js';
import { getClientIp } from '../utils/clientIp.js';

const router = express.Router();

// `navigator.sendBeacon` gửi body dạng Blob. Nếu Blob có type 'application/json'
// thì express.json() (đã mount ở app level) xử lý được; nếu là 'text/plain'
// thì cần express.text() để đọc body thủ công.
const textBodyParser = express.text({ type: ['text/plain', 'text/*'], limit: '4kb' });

const VISIT_TTL_DAYS = 3;

/**
 * Ghi nhận một lượt truy cập (session).
 *
 * Body: { sessionId: string }
 *
 * Dedup: insert vào `visitsessions` với unique (sessionId, date). Nếu insert
 * trùng (E11000) nghĩa là phiên này đã được tính hôm nay → bỏ qua, không
 * tăng `visits`.
 *
 * Endpoint này KHÔNG yêu cầu đăng nhập và chấp nhận `sendBeacon` từ frontend
 * (Content-Type có thể là text/plain → dùng express.text() phía trên).
 */
router.post('/visit', textBodyParser, generalLimiter, async (req, res) => {
  try {
    // Body có thể là object (JSON) hoặc chuỗi (text/plain từ sendBeacon).
    let payload = req.body;
    if (typeof payload === 'string') {
      try {
        payload = JSON.parse(payload);
      } catch (_) {
        payload = {};
      }
    }

    const sessionId = String(payload?.sessionId || '').trim();

    if (!sessionId) {
      return res.status(400).json({ message: 'Thiếu sessionId' });
    }
    if (sessionId.length > 128) {
      return res.status(400).json({ message: 'sessionId không hợp lệ' });
    }

    const dateKey = vnDateKey();
    const now = new Date();

    try {
      await VisitSession.create({
        sessionId,
        date: dateKey,
        dateAt: now,
        ipAddress: getClientIp(req) || '',
        userAgent: String(req.get('user-agent') || '').slice(0, 300),
        expiresAt: new Date(now.getTime() + VISIT_TTL_DAYS * 24 * 60 * 60 * 1000),
      });
    } catch (err) {
      // Duplicate key → phiên này đã được tính trong ngày → bỏ qua.
      if (err.code === 11000) {
        return res.status(200).json({ counted: false, reason: 'duplicate' });
      }
      throw err;
    }

    // Insert mới → tăng số lượt truy cập của ngày hôm nay.
    await recordStat(dateKey, { visits: 1 });

    res.status(200).json({ counted: true, date: dateKey });
  } catch (error) {
    console.error('[analytics] visit error:', error.message);
    // Không làm frontend lỗi vì chỉ là số liệu thống kê.
    res.status(200).json({ counted: false, error: error.message });
  }
});

export default router;
