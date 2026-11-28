import mongoose from 'mongoose';

/**
 * Số liệu tổng hợp theo ngày (múi giờ Asia/Ho_Chi_Minh).
 *
 * Mỗi dòng tương ứng 1 ngày lịch theo giờ VN, `_id` là chuỗi 'YYYY-MM-DD'
 * (ví dụ '2026-11-28'). Cách này giúp:
 *   - Ghi số liệu tăng dần bằng `$inc` (O(1), không cần đọc lại).
 *   - Gộp tuần/tháng/năm chỉ bằng cách đọc các dòng ngày rồi cộng trong JS
 *     (dữ liệu nhỏ, không cần $dateToString phức tạp, tránh lệch múi giờ).
 *
 * Các trường:
 *   - visits        : số phiên truy cập (session) trong ngày.
 *   - ordersCount   : số đơn có status='completed' trong ngày.
 *   - revenue       : tổng tiền của các đơn completed trong ngày.
 *   - depositsCount : số lệnh nạp được duyệt (approved) trong ngày.
 *   - depositsAmount: tổng tiền nạp được duyệt trong ngày.
 *   - accountsSold  : số tài khoản bán ra (số item trong các đơn completed).
 */
const dailyStatSchema = new mongoose.Schema(
  {
    _id: {
      type: String,
      required: true,
    },
    // Lưu thêm ngày dạng Date để tiện query theo khoảng thời gian nếu cần.
    date: {
      type: Date,
      required: true,
    },
    visits: {
      type: Number,
      default: 0,
    },
    ordersCount: {
      type: Number,
      default: 0,
    },
    revenue: {
      type: Number,
      default: 0,
    },
    depositsCount: {
      type: Number,
      default: 0,
    },
    depositsAmount: {
      type: Number,
      default: 0,
    },
    accountsSold: {
      type: Number,
      default: 0,
    },
  },
  {
    timestamps: true,
  }
);

// Truy vấn theo khoảng ngày (dùng cho backfill và báo cáo).
dailyStatSchema.index({ date: 1 });

export default mongoose.model('DailyStat', dailyStatSchema);
