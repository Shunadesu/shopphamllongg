import DailyStat from '../models/DailyStat.js';
import Order from '../models/Order.js';
import DepositRequest from '../models/DepositRequest.js';
import { vnDateKey, vnDayStart } from '../utils/vnTime.js';

/**
 * Service ghi số liệu thống kê theo ngày.
 *
 * Nguyên tắc:
 *   - Số liệu được GHI TĂNG DẦN ($inc) vào collection `dailystats`.
 *   - Mỗi ngày (giờ VN) là 1 document, `_id` = 'YYYY-MM-DD'.
 *   - Mọi nơi cần cập nhật số liệu đều gọi hàm ở đây để tránh lặp code.
 *   - Mỗi đơn / lệnh nạp chỉ được tính 1 lần nhờ bộ đếm `statsCount`
 *     (claim bằng findOneAndUpdate → an toàn kể cả khi 2 luồng chạy song song).
 *     Dùng counter thay vì boolean vì vòng đời đơn có thể đi qua nhiều lần
 *     đổi trạng thái (completed → cancelled → completed).
 */

/**
 * Ghi tăng số liệu cho một ngày.
 *
 * @param {Date|string} date - Ngày (giờ VN). Nhận Date, chuỗi ISO, hoặc chuỗi
 *                            'YYYY-MM-DD' (đã là ngày VN).
 * @param {Object} delta - Các trường cần cộng thêm, ví dụ:
 *                          { visits: 1, revenue: 100000 }
 * @returns {Promise<Object|null>} Document sau khi cập nhật, hoặc null nếu
 *                                   không có gì để ghi.
 */
export async function recordStat(date, delta) {
  if (!delta || typeof delta !== 'object') return null;

  // Loại bỏ các field không hợp lệ / giá trị 0 để tránh ghi thừa.
  const inc = {};
  for (const [key, value] of Object.entries(delta)) {
    if (typeof value !== 'number' || !Number.isFinite(value)) continue;
    if (value === 0) continue;
    inc[key] = value;
  }

  if (Object.keys(inc).length === 0) return null;

  const dateKey = normalizeDateKey(date);

  try {
    return await DailyStat.findOneAndUpdate(
      { _id: dateKey },
      {
        $inc: inc,
        // `date` luôn là 00:00 giờ VN của ngày tương ứng.
        $set: { date: vnDayStart(dateKey) },
      },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );
  } catch (err) {
    // Ghi số liệu là thao tác phụ — lỗi ở đây KHÔNG được làm sập luồng chính
    // (duyệt nạp, thanh toán...). Chỉ log để admin tra.
    console.error(`[dailyStats] recordStat(${dateKey}) failed:`, err.message);
    return null;
  }
}

/**
 * Chuẩn hoá input thành khoá ngày 'YYYY-MM-DD' theo giờ VN.
 * - Date / ISO string → chuyển sang ngày VN.
 * - Chuỗi 'YYYY-MM-DD' → giữ nguyên (đã là ngày VN).
 * @param {Date|string|number} date
 * @returns {string}
 */
export function normalizeDateKey(date) {
  if (typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return date;
  }
  return vnDateKey(date);
}

/**
 * Ghi số liệu cho một đơn hàng vừa chuyển sang 'completed'.
 *
 * Đơn có thể được "completed" từ nhiều nơi (mua trực tiếp, checkout, admin
 * đổi trạng thái) → dùng bộ đếm `statsCount` trên Order để chỉ tính đúng
 * 1 lần.
 *
 * Vòng đời đơn có thể đi qua nhiều lần đổi trạng thái
 * (completed → cancelled → completed). Vì vậy ta dùng COUNTER thay vì cờ
 * boolean: mỗi lần ghi thì +1, mỗi lần hoàn tác thì -1, trạng thái "đang
 * được tính" = statsCount > 0.
 *
 * @param {Object} order - Order document (cần _id, totalAmount, items, createdAt)
 * @returns {Promise<boolean>} true nếu lần này là lần ghi đầu tiên
 */
export async function recordOrderCompleted(order) {
  if (!order || !order._id) return false;

  // Claim: chỉ đơn CHƯA được tính mới qua được bước này.
  //   - `statsRecorded: { $ne: true }` chặn trường hợp dữ liệu cũ đã được
  //     cờ boolean ghi trước đó (tránh đếm trùng).
  //   - `statsCount < 1` (hoặc chưa có field) → đơn hiện chưa nằm trong số liệu.
  const claimed = await Order.findOneAndUpdate(
    {
      _id: order._id,
      statsRecorded: { $ne: true },
      $or: [{ statsCount: { $exists: false } }, { statsCount: { $lt: 1 } }],
    },
    { $inc: { statsCount: 1 }, $set: { statsRecorded: true } },
    { new: true }
  );

  if (!claimed) return false;

  const totalAmount = Number(order.totalAmount) || 0;
  const accountsSold = Array.isArray(order.items) ? order.items.length : 0;

  await recordStat(order.createdAt || new Date(), {
    ordersCount: 1,
    revenue: totalAmount,
    accountsSold,
  });

  return true;
}

/**
 * Hoàn tác số liệu của một đơn bị huỷ (đơn trước đó đã completed).
 *
 * Claim bằng `statsCount`:
 *   - Nhánh 1: đơn đang được tính (statsCount >= 1) → giảm 1.
 *   - Nhánh 2: dữ liệu cũ (chưa có statsCount) nhưng cờ boolean đã bật →
 *     đặt statsCount = 0 (không dùng $inc để tránh ra -1).
 *
 * @param {Object} order - Order document
 * @returns {Promise<boolean>} true nếu đã hoàn tác
 */
export async function revertOrderStats(order) {
  if (!order || !order._id) return false;

  // Nhánh 1: bộ đếm đang dương → giảm 1.
  let claimed = await Order.findOneAndUpdate(
    { _id: order._id, statsCount: { $gte: 1 } },
    { $inc: { statsCount: -1 }, $set: { statsRecorded: false } },
    { new: true }
  );

  if (!claimed) {
    // Nhánh 2: dữ liệu cũ — chưa có statsCount nhưng cờ boolean đã bật.
    claimed = await Order.findOneAndUpdate(
      { _id: order._id, statsCount: { $exists: false }, statsRecorded: true },
      { $set: { statsCount: 0, statsRecorded: false } },
      { new: true }
    );
  }

  if (!claimed) return false;

  const totalAmount = Number(order.totalAmount) || 0;
  const accountsSold = Array.isArray(order.items) ? order.items.length : 0;

  await recordStat(order.createdAt || new Date(), {
    ordersCount: -1,
    revenue: -totalAmount,
    accountsSold: -accountsSold,
  });

  return true;
}

/**
 * Ghi số liệu cho một lệnh nạp vừa được duyệt.
 *
 * Có 3 đường duyệt (admin panel / Telegram bot / auto-approve SePay) → dùng
 * bộ đếm `statsCount` trên DepositRequest để chỉ tính đúng 1 lần.
 *
 * @param {Object} deposit - DepositRequest document (cần _id, amount, processedAt)
 * @returns {Promise<boolean>} true nếu lần này là lần ghi đầu tiên
 */
export async function recordDepositApproved(deposit) {
  if (!deposit || !deposit._id) return false;

  // Claim: chỉ lệnh nạp CHƯA được tính mới qua được bước này.
  const claimed = await DepositRequest.findOneAndUpdate(
    {
      _id: deposit._id,
      statsRecorded: { $ne: true },
      $or: [{ statsCount: { $exists: false } }, { statsCount: { $lt: 1 } }],
    },
    { $inc: { statsCount: 1 }, $set: { statsRecorded: true } },
    { new: true }
  );

  if (!claimed) return false;

  // Số tiền thực cộng vào số dư: ưu tiên receivedAmount, fallback amount.
  // (Với thẻ cào, `amount` đã được set sẵn = receivedAmount nên hai giá trị
  //  trùng nhau; với ATM thì receivedAmount = null → dùng amount.)
  const credited =
    typeof deposit.receivedAmount === 'number' && deposit.receivedAmount !== null
      ? deposit.receivedAmount
      : Number(deposit.amount) || 0;

  await recordStat(deposit.processedAt || new Date(), {
    depositsCount: 1,
    depositsAmount: credited,
  });

  return true;
}

/**
 * Đọc số liệu trong khoảng ngày (giờ VN).
 *
 * @param {string} fromKey - 'YYYY-MM-DD'
 * @param {string} toKey   - 'YYYY-MM-DD'
 * @returns {Promise<Object[]>}
 */
export async function getDailyStats(fromKey, toKey) {
  return DailyStat.find({
    _id: { $gte: fromKey, $lte: toKey },
  }).lean();
}

export default {
  recordStat,
  recordOrderCompleted,
  revertOrderStats,
  recordDepositApproved,
  getDailyStats,
  normalizeDateKey,
};
