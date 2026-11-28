import express from 'express';
import DailyStat from '../models/DailyStat.js';
import { adminAuth } from '../middleware/auth.js';
import {
  vnDateKey,
  vnDayStart,
  vnWeekKey,
  vnMonthKey,
  vnYearKey,
} from '../utils/vnTime.js';

const router = express.Router();

/**
 * API thống kê truy cập / đơn / nạp theo ngày, tuần, tháng, năm.
 *
 * GET /api/admin/analytics?granularity=day|week|month|year&from=&to=
 *
 * Dữ liệu nguồn là collection `dailystats` — mỗi document là 1 ngày giờ VN
 * (`_id` = 'YYYY-MM-DD'). Việc gộp tuần/tháng/năm thực hiện trong JS vì
 * dữ liệu nhỏ (vài trăm dòng) và tránh phải xử lý `$dateToString` với
 * timezone phức tạp.
 */

const GRANULARITIES = ['day', 'week', 'month', 'year'];

// Số khoá ngày mặc định cho mỗi mức gộp (khi không truyền from/to).
const DEFAULT_RANGE = {
  day: 30,
  week: 12,
  month: 12,
  year: 5,
};

/**
 * Chuỗi số tiền dạng '1.000.000'.
 */
const money = (v) => (Number(v) || 0).toLocaleString('vi-VN');

/**
 * Khoá nhóm theo granularity từ một khoá ngày 'YYYY-MM-DD'.
 * @param {string} dateKey
 * @param {string} granularity
 * @returns {string}
 */
function bucketOf(dateKey, granularity) {
  // dateKey đã là ngày VN → dùng Date tại 00:00 VN để tính tuần/tháng/năm.
  const d = vnDayStart(dateKey);
  switch (granularity) {
    case 'week':
      return vnWeekKey(d);
    case 'month':
      return vnMonthKey(d);
    case 'year':
      return vnYearKey(d);
    case 'day':
    default:
      return dateKey;
  }
}

/**
 * Nhãn hiển thị cho một khoá nhóm.
 */
function labelOf(bucketKey, granularity) {
  switch (granularity) {
    case 'week': {
      // '2026-W48' → 'Tuần 48/2026'
      const m = /^(\d{4})-W(\d{2})$/.exec(bucketKey);
      return m ? `Tuần ${m[2]}/${m[1]}` : bucketKey;
    }
    case 'month': {
      // '2026-11' → '11/2026'
      const m = /^(\d{4})-(\d{2})$/.exec(bucketKey);
      return m ? `${m[2]}/${m[1]}` : bucketKey;
    }
    case 'year':
      return bucketKey;
    case 'day':
    default: {
      // '2026-11-28' → '28/11'
      const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(bucketKey);
      return m ? `${m[3]}/${m[2]}` : bucketKey;
    }
  }
}

/**
 * Tính khoảng ngày mặc định theo granularity.
 * @param {string} granularity
 * @returns {{from: string, to: string}}
 */
function defaultRange(granularity) {
  const to = vnDateKey();
  const days = DEFAULT_RANGE[granularity] || 30;
  const fromDate = new Date(vnDayStart(to).getTime() - (days - 1) * 24 * 3600 * 1000);
  return { from: vnDateKey(fromDate), to };
}

/**
 * Chuẩn hoá tham số from/to. Nếu truyền 'YYYY-MM-DD' thì dùng nguyên vẹn.
 */
function normalizeBoundary(value, fallback) {
  if (!value) return fallback;
  const str = String(value).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) return str;
  const parsed = new Date(str);
  if (Number.isNaN(parsed.getTime())) return fallback;
  return vnDateKey(parsed);
}

/**
 * GET /api/admin/analytics
 */
router.get('/', adminAuth, async (req, res) => {
  try {
    const granularity = GRANULARITIES.includes(req.query.granularity)
      ? req.query.granularity
      : 'day';

    const defaults = defaultRange(granularity);
    let from = normalizeBoundary(req.query.from, defaults.from);
    let to = normalizeBoundary(req.query.to, defaults.to);

    if (from > to) {
      [from, to] = [to, from];
    }

    const rows = await DailyStat.find({
      _id: { $gte: from, $lte: to },
    }).lean();

    // Gom các dòng ngày theo bucket của granularity.
    const buckets = new Map();
    for (const row of rows) {
      const key = bucketOf(row._id, granularity);
      const acc = buckets.get(key) || {
        key,
        label: labelOf(key, granularity),
        visits: 0,
        ordersCount: 0,
        revenue: 0,
        depositsCount: 0,
        depositsAmount: 0,
        accountsSold: 0,
      };
      acc.visits += row.visits || 0;
      acc.ordersCount += row.ordersCount || 0;
      acc.revenue += row.revenue || 0;
      acc.depositsCount += row.depositsCount || 0;
      acc.depositsAmount += row.depositsAmount || 0;
      acc.accountsSold += row.accountsSold || 0;
      buckets.set(key, acc);
    }

    // Sắp xếp theo khoá tăng dần (khoá dạng chuỗi sort được theo thứ tự).
    const series = Array.from(buckets.values()).sort((a, b) =>
      a.key < b.key ? -1 : a.key > b.key ? 1 : 0
    );

    // Tổng toàn khoảng.
    const totals = series.reduce(
      (acc, cur) => {
        acc.visits += cur.visits;
        acc.ordersCount += cur.ordersCount;
        acc.revenue += cur.revenue;
        acc.depositsCount += cur.depositsCount;
        acc.depositsAmount += cur.depositsAmount;
        acc.accountsSold += cur.accountsSold;
        return acc;
      },
      {
        visits: 0,
        ordersCount: 0,
        revenue: 0,
        depositsCount: 0,
        depositsAmount: 0,
        accountsSold: 0,
      }
    );

    res.json({
      granularity,
      from,
      to,
      series,
      totals,
      totalsFormatted: {
        revenue: money(totals.revenue),
        depositsAmount: money(totals.depositsAmount),
      },
    });
  } catch (error) {
    console.error('Get analytics error:', error);
    res.status(500).json({ message: 'Lỗi server', error: error.message });
  }
});

export default router;
