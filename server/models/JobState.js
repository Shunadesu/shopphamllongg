import mongoose from 'mongoose';

/**
 * Trạng thái của các job nền (cron-like) — dùng để chống chạy trùng
 * khi server restart.
 *
 * Ví dụ: key 'dailyReport:2026-11-28' được tạo (unique) khi job báo cáo
 * cuối ngày bắt đầu chạy cho ngày 28/11.
 *
 * `meta` lưu trạng thái chi tiết của job:
 *   - meta.status = 'sending' → job đang chạy (chưa chắc đã gửi xong).
 *   - meta.status = 'sent'    → job đã hoàn tất thành công, không chạy lại.
 *
 * Vì marker chỉ chuyển sang 'sent' SAU khi gửi thành công, nếu server crash
 * giữa chừng thì lần chạy sau vẫn gửi lại được (không mất báo cáo).
 */
const jobStateSchema = new mongoose.Schema(
  {
    key: {
      type: String,
      required: true,
      unique: true,
      index: true,
    },
    // Lưu thêm thông tin tuỳ chọn (ví dụ payload báo cáo đã gửi).
    meta: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
  },
  {
    timestamps: true,
  }
);

export default mongoose.model('JobState', jobStateSchema);
