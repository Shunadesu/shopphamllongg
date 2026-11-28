import mongoose from 'mongoose';

/**
 * Một phiên truy cập (session) của frontend.
 *
 * Định nghĩa theo plan:
 *   - Một phiên = một lần mở trình duyệt/tab, hết hạn sau 30 phút không hoạt động.
 *   - Mỗi phiên chỉ tính 1 lượt truy cập trong một ngày (giờ VN).
 *
 * Vì vậy khóa dedup là cặp (sessionId, date). Nếu chỉ unique theo sessionId
 * thì một phiên kéo dài qua nửa đêm sẽ không được tính cho ngày mới.
 *
 * TTL index: tự xoá sau 3 ngày để collection không phình vô hạn.
 */
const visitSessionSchema = new mongoose.Schema(
  {
    sessionId: {
      type: String,
      required: true,
    },
    // Ngày theo giờ VN, định dạng 'YYYY-MM-DD'.
    date: {
      type: String,
      required: true,
    },
    // Ngày theo giờ VN dạng Date (để query theo khoảng thời gian).
    dateAt: {
      type: Date,
      required: true,
    },
    // Người dùng đã đăng nhập (nếu có) — chỉ để thống kê, không bắt buộc.
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    ipAddress: {
      type: String,
      default: '',
    },
    userAgent: {
      type: String,
      default: '',
    },
    expiresAt: {
      type: Date,
      required: true,
    },
  },
  {
    timestamps: true,
  }
);

// Mỗi phiên chỉ tính 1 lượt/ngày.
visitSessionSchema.index({ sessionId: 1, date: 1 }, { unique: true });
// TTL — tự dọn sau 3 ngày.
visitSessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
visitSessionSchema.index({ dateAt: -1 });

export default mongoose.model('VisitSession', visitSessionSchema);
