import express from 'express';
import DepositRequest from '../models/DepositRequest.js';
import GameAccount from '../models/GameAccount.js';
import User from '../models/User.js';
import { generalLimiter } from '../middleware/rateLimiter.js';

const router = express.Router();

// Cache ngắn để dải thông báo trên mọi trang chủ không query DB liên tục.
const CACHE_TTL_MS = 30 * 1000;
const PER_TYPE = 12;
const MAX_ITEMS = 20;
let _cache = { ts: 0, items: null };

// Che tên người dùng trước khi trả ra công khai: ưu tiên username (vd. tuan1234567 → tuan***67),
// fallback fullName (vd. Nguyễn Văn A → Nguy***A). Không trả userId/email/SĐT.
function maskDisplayName(user) {
  const username = String(user?.username || '').trim();
  if (username) {
    if (username.length <= 4) return `${username.slice(0, 1)}***${username.slice(-1)}`;
    return `${username.slice(0, 4)}***${username.slice(-2)}`;
  }

  const fullName = String(user?.fullName || '').trim();
  if (!fullName) return 'khách hàng';

  const parts = fullName.split(/\s+/);
  const first = parts[0];
  const last = parts.length > 1 ? parts[parts.length - 1] : '';
  return `${first.slice(0, Math.min(3, first.length))}***${last ? last.slice(0, 1) : ''}`;
}

// Xen kẽ nạp tiền / mua acc để dải ticker luôn có cả 2 loại thay vì bị
// một loại lấn át khi số lệnh nạp nhiều hơn số đơn mua (hoặc ngược lại).
function interleaveActivities(deposits, purchases) {
  const items = [];
  const max = Math.max(deposits.length, purchases.length);

  for (let i = 0; i < max && items.length < MAX_ITEMS; i += 1) {
    if (deposits[i]) items.push(deposits[i]);
    if (purchases[i]) items.push(purchases[i]);
  }

  return items;
}

// Public: hoạt động gần đây cho dải thông báo (nạp tiền + mua tài khoản FCO).
// Phải mount ở /api/activity thay vì /api/deposits để client chưa đăng nhập
// không bị interceptor trong frontend/src/utils/api.js chặn.
router.get('/recent', generalLimiter, async (req, res) => {
  try {
    if (_cache.items && Date.now() - _cache.ts < CACHE_TTL_MS) {
      return res.json({ items: _cache.items });
    }

    const [depositDocs, purchaseDocs] = await Promise.all([
      DepositRequest.aggregate([
        { $match: { status: 'approved' } },
        { $addFields: { activityAt: { $ifNull: ['$processedAt', '$createdAt'] } } },
        { $sort: { activityAt: -1 } },
        { $limit: PER_TYPE },
        { $project: { _id: 0, userId: 1, amount: 1, receivedAmount: 1, activityAt: 1 } },
      ]),
      GameAccount.aggregate([
        { $match: { status: 'sold', soldTo: { $ne: null } } },
        { $addFields: { activityAt: { $ifNull: ['$soldAt', '$createdAt'] } } },
        { $sort: { activityAt: -1 } },
        { $limit: PER_TYPE },
        { $project: { _id: 0, soldTo: 1, title: 1, price: 1, activityAt: 1 } },
      ]),
    ]);

    const userIds = [
      ...new Set(
        [...depositDocs, ...purchaseDocs]
          .map((doc) => doc.userId || doc.soldTo)
          .filter(Boolean)
          .map(String)
      ),
    ];

    const users = userIds.length
      ? await User.find({ _id: { $in: userIds } }).select('username fullName').lean()
      : [];
    const userMap = new Map(users.map((u) => [String(u._id), u]));

    const deposits = depositDocs
      .map((doc) => ({
        type: 'deposit',
        name: maskDisplayName(userMap.get(String(doc.userId))),
        amount: Number(doc.receivedAmount ?? doc.amount) || 0,
        at: new Date(doc.activityAt).getTime(),
      }))
      .filter((item) => item.amount > 0);

    const purchases = purchaseDocs
      .map((doc) => ({
        type: 'purchase',
        name: maskDisplayName(userMap.get(String(doc.soldTo))),
        accountTitle: String(doc.title || 'FCO').trim().slice(0, 100),
        price: Number(doc.price) || 0,
        at: new Date(doc.activityAt).getTime(),
      }))
      .filter((item) => item.accountTitle);

    const items = interleaveActivities(deposits, purchases);
    _cache = { ts: Date.now(), items };

    return res.json({ items });
  } catch (error) {
    console.error('Get recent activity error:', error);
    return res.status(500).json({ message: 'Lỗi server', error: error.message });
  }
});

export default router;
