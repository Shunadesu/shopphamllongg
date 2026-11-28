/**
 * Script: backfill số liệu thống kê theo ngày (DailyStat) từ dữ liệu cũ.
 *
 * Vì `dailystats` là collection mới, các đơn hàng và lệnh nạp đã tồn tại
 * trước khi triển khai sẽ không có số liệu. Script này gộp lại từ:
 *   - collection `orders`        (status = 'completed')
 *   - collection `depositrequests` (status = 'approved')
 *
 * Lưu ý về mốc thời gian:
 *   - Đơn hàng  : tính theo `createdAt` (giờ VN) — khớp với Dashboard hiện tại.
 *   - Lệnh nạp  : tính theo `processedAt` (giờ VN) — lúc lệnh nạp được duyệt.
 *                 Fallback `createdAt` cho dữ liệu cũ chưa có processedAt.
 *
 * Lượt truy cập (visits) trước khi triển khai sẽ không có dữ liệu — không thể
 * backfill được vì không có log truy cập lịch sử.
 *
 * Cách dùng:
 *   npm run backfill:daily-stats
 *   npm run backfill:daily-stats -- --dry-run     # chỉ xem, không ghi
 *   npm run backfill:daily-stats -- --from=2026-01-01 --to=2026-11-30
 *
 * Script idempotent — chạy lại nhiều lần vẫn cho kết quả giống nhau
 * (ghi đè bằng giá trị đã gộp, không cộng dồn).
 */

import mongoose from 'mongoose';
import dotenv from 'dotenv';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

dotenv.config({ path: join(__dirname, '..', '.env') });

const Order = (await import('../models/Order.js')).default;
const DepositRequest = (await import('../models/DepositRequest.js')).default;
const DailyStat = (await import('../models/DailyStat.js')).default;
const { vnDateKey, vnDayStart } = await import('../utils/vnTime.js');

/**
 * Gom số liệu đơn hàng theo ngày VN.
 * @param {Object} range { from?: string, to?: string }
 * @returns {Promise<Map<string, Object>>}
 */
async function aggregateOrders(range) {
  const match = { status: 'completed' };
  if (range.from || range.to) {
    match.createdAt = {};
    if (range.from) match.createdAt.$gte = vnDayStart(range.from);
    if (range.to) match.createdAt.$lte = vnDayStart(range.to);
  }

  const rows = await Order.aggregate([
    { $match: match },
    {
      $project: {
        createdAt: 1,
        totalAmount: 1,
        itemsCount: { $size: { $ifNull: ['$items', []] } },
      },
    },
  ]);

  const byDate = new Map();
  for (const row of rows) {
    const key = vnDateKey(row.createdAt);
    const acc = byDate.get(key) || {
      ordersCount: 0,
      revenue: 0,
      accountsSold: 0,
      orderIds: [],
    };
    acc.ordersCount += 1;
    acc.revenue += Number(row.totalAmount) || 0;
    acc.accountsSold += row.itemsCount || 0;
    byDate.set(key, acc);
  }

  return byDate;
}

/**
 * Đồng bộ cờ `statsCount` / `statsRecorded` của các đơn trong khoảng đã
 * backfill, cho khớp với số liệu vừa ghi vào DailyStat.
 *
 * Mục đích: sau khi backfill, nếu admin huỷ một đơn đã có sẵn trong lịch sử
 * thì `revertOrderStats` phải tìm được đơn đó (statsCount >= 1) mới trừ số
 * liệu đi. Nếu không đánh dấu, đơn bị huỷ sẽ không được trừ → lệch số liệu.
 *
 * Đơn đang 'completed'  → statsCount = 1 (đang được tính).
 * Đơn không còn completed → statsCount = 0 (không được tính).
 *
 * @param {Object} range { from?: string, to?: string }
 */
async function reconcileOrderFlags(range) {
  const filter = {};
  if (range.from || range.to) {
    filter.createdAt = {};
    if (range.from) filter.createdAt.$gte = vnDayStart(range.from);
    if (range.to) filter.createdAt.$lte = vnDayStart(range.to);
  }

  // Đơn đang completed → đang được tính trong DailyStat.
  const counted = await Order.updateMany(
    { ...filter, status: 'completed' },
    { $set: { statsCount: 1, statsRecorded: true } }
  );

  // Đơn không còn completed (cancelled / pending) → không được tính.
  const notCounted = await Order.updateMany(
    { ...filter, status: { $ne: 'completed' } },
    { $set: { statsCount: 0, statsRecorded: false } }
  );

  return (counted.modifiedCount || 0) + (notCounted.modifiedCount || 0);
}

/**
 * Gom số liệu lệnh nạp theo ngày VN (theo processedAt).
 * @param {Object} range { from?: string, to?: string }
 * @returns {Promise<Map<string, Object>>}
 */
async function aggregateDeposits(range) {
  const match = { status: 'approved' };
  if (range.from || range.to) {
    // processedAt có thể null (dữ liệu cũ) → lọc theo createdAt cho fallback.
    const from = range.from ? vnDayStart(range.from) : null;
    const to = range.to ? vnDayStart(range.to) : null;
    if (from && to) {
      match.$or = [
        { processedAt: { $gte: from, $lte: to } },
        { processedAt: null, createdAt: { $gte: from, $lte: to } },
      ];
    } else if (from) {
      match.$or = [
        { processedAt: { $gte: from } },
        { processedAt: null, createdAt: { $gte: from } },
      ];
    } else if (to) {
      match.$or = [
        { processedAt: { $lte: to } },
        { processedAt: null, createdAt: { $lte: to } },
      ];
    }
  }

  const rows = await DepositRequest.aggregate([
    { $match: match },
    {
      $project: {
        processedAt: 1,
        createdAt: 1,
        amount: 1,
        receivedAmount: 1,
      },
    },
  ]);

  const byDate = new Map();
  for (const row of rows) {
    const at = row.processedAt || row.createdAt;
    const key = vnDateKey(at);
    const credited =
      typeof row.receivedAmount === 'number' && row.receivedAmount !== null
        ? row.receivedAmount
        : Number(row.amount) || 0;

    const acc = byDate.get(key) || { depositsCount: 0, depositsAmount: 0 };
    acc.depositsCount += 1;
    acc.depositsAmount += credited;
    byDate.set(key, acc);
  }

  return byDate;
}

/**
 * Đồng bộ cờ `statsCount` / `statsRecorded` của các lệnh nạp trong khoảng đã
 * backfill (xem giải thích ở `reconcileOrderFlags`).
 *
 * @param {Object} range { from?: string, to?: string }
 */
async function reconcileDepositFlags(range) {
  const from = range.from ? vnDayStart(range.from) : null;
  const to = range.to ? vnDayStart(range.to) : null;

  const filter = {};
  if (from && to) {
    filter.$or = [
      { processedAt: { $gte: from, $lte: to } },
      { processedAt: null, createdAt: { $gte: from, $lte: to } },
    ];
  } else if (from) {
    filter.$or = [
      { processedAt: { $gte: from } },
      { processedAt: null, createdAt: { $gte: from } },
    ];
  } else if (to) {
    filter.$or = [
      { processedAt: { $lte: to } },
      { processedAt: null, createdAt: { $lte: to } },
    ];
  }

  const counted = await DepositRequest.updateMany(
    { ...filter, status: 'approved' },
    { $set: { statsCount: 1, statsRecorded: true } }
  );

  const notCounted = await DepositRequest.updateMany(
    { ...filter, status: { $ne: 'approved' } },
    { $set: { statsCount: 0, statsRecorded: false } }
  );

  return (counted.modifiedCount || 0) + (notCounted.modifiedCount || 0);
}

async function main() {
  const args = process.argv.slice(2);
  const dryRun = args.includes('--dry-run');

  const getArg = (name) => {
    const found = args.find((a) => a.startsWith(`--${name}=`));
    return found ? found.split('=')[1] : undefined;
  };

  const range = { from: getArg('from'), to: getArg('to') };

  if (!process.env.MONGODB_URI) {
    console.error('❌ Không tìm thấy MONGODB_URI trong server/.env');
    process.exit(1);
  }

  console.log('🔌 Đang kết nối MongoDB...');
  await mongoose.connect(process.env.MONGODB_URI);
  console.log('✅ Kết nối thành công\n');

  console.log('📦 Đang gộp đơn hàng (completed)...');
  const ordersByDate = await aggregateOrders(range);
  console.log(`   → ${ordersByDate.size} ngày có đơn hàng`);

  console.log('💰 Đang gộp lệnh nạp (approved)...');
  const depositsByDate = await aggregateDeposits(range);
  console.log(`   → ${depositsByDate.size} ngày có lệnh nạp\n`);

  // Hợp nhất các ngày.
  const allDates = new Set([...ordersByDate.keys(), ...depositsByDate.keys()]);
  const sortedDates = Array.from(allDates).sort();

  if (sortedDates.length === 0) {
    console.log('⚠️  Không có dữ liệu để backfill.');
    await mongoose.disconnect();
    process.exit(0);
  }

  let written = 0;
  for (const dateKey of sortedDates) {
    const o = ordersByDate.get(dateKey) || {};
    const d = depositsByDate.get(dateKey) || {};

    const payload = {
      ordersCount: o.ordersCount || 0,
      revenue: o.revenue || 0,
      accountsSold: o.accountsSold || 0,
      depositsCount: d.depositsCount || 0,
      depositsAmount: d.depositsAmount || 0,
    };

    if (dryRun) {
      console.log(
        `   [dry-run] ${dateKey}  đơn=${payload.ordersCount}  doanh thu=${payload.revenue.toLocaleString('vi-VN')}đ  ` +
        `tài khoản=${payload.accountsSold}  nạp=${payload.depositsCount} (${payload.depositsAmount.toLocaleString('vi-VN')}đ)`
      );
      written++;
      continue;
    }

    // Ghi đè (không cộng dồn) → chạy lại script vẫn cho kết quả giống nhau.
    // `visits` KHÔNG bị đụng tới (không có dữ liệu lịch sử để backfill).
    await DailyStat.updateOne(
      { _id: dateKey },
      {
        $set: {
          date: vnDayStart(dateKey),
          ...payload,
        },
        $setOnInsert: { visits: 0 },
      },
      { upsert: true }
    );

    written++;
  }

  if (dryRun) {
    console.log(`\n🧪 DRY RUN — chưa ghi gì cả. Tổng ${written} ngày sẽ được cập nhật.`);
    console.log('💡 Ngoài ra sẽ đồng bộ cờ statsCount/statsRecorded cho đơn & lệnh nạp trong khoảng.');
  } else {
    console.log(`\n✅ Đã backfill ${written} ngày vào collection 'dailystats'.`);

    // Đồng bộ cờ chống đếm trùng cho đơn / lệnh nạp trong khoảng đã backfill.
    // Nhờ đó, nếu admin huỷ một đơn có sẵn trong lịch sử thì `revertOrderStats`
    // sẽ trừ đúng số liệu tương ứng.
    const ordersMarked = await reconcileOrderFlags(range);
    const depositsMarked = await reconcileDepositFlags(range);
    console.log(
      `🔖 Đã đồng bộ cờ thống kê: ${ordersMarked} đơn, ${depositsMarked} lệnh nạp.`
    );

    console.log('💡 Mở trang Thống kê trong admin panel để xem biểu đồ.\n');
  }

  await mongoose.disconnect();
  process.exit(0);
}

main().catch((err) => {
  console.error('❌ Lỗi:', err.message);
  console.error(err);
  mongoose.disconnect().finally(() => process.exit(1));
});
