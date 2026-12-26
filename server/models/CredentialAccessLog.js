import mongoose from 'mongoose';

// Audit riêng cho việc đọc thông tin đăng nhập (credentials) của tài khoản game.
// Không bao giờ lưu username/password vào log — chỉ lưu metadata truy cập.
const credentialAccessLogSchema = new mongoose.Schema({
  accountId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'GameAccount',
    required: true
  },
  orderId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Order',
    default: null
  },
  // Một trong hai: người mua (user) hoặc admin. Không cả hai cùng lúc.
  userId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    default: null
  },
  adminId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    default: null
  },
  action: {
    type: String,
    enum: ['reveal', 'copy', 'admin_view', 'verify'],
    required: true
  },
  ip: {
    type: String,
    default: ''
  },
  userAgent: {
    type: String,
    default: ''
  },
  // IP hiện tại không khớp Order.ipAddress và không nằm trong User.trustedIps.
  isNewIp: {
    type: Boolean,
    default: false
  }
}, {
  timestamps: true
});

credentialAccessLogSchema.index({ createdAt: -1 });
credentialAccessLogSchema.index({ userId: 1, createdAt: -1 });
credentialAccessLogSchema.index({ adminId: 1, createdAt: -1 });
credentialAccessLogSchema.index({ accountId: 1, createdAt: -1 });
credentialAccessLogSchema.index({ orderId: 1, createdAt: -1 });

export default mongoose.model('CredentialAccessLog', credentialAccessLogSchema);
