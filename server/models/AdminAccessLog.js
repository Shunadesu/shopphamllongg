import mongoose from 'mongoose';

const adminAccessLogSchema = new mongoose.Schema({
  // Optional vì sự kiện bị chặn có thể xảy ra trước khi xác định được admin.
  adminId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    default: null
  },
  adminUsername: {
    type: String,
    required: true,
    default: 'unknown'
  },
  eventType: {
    type: String,
    enum: ['request', 'login_success', 'access_blocked', 'ip_verification_sent', 'ip_approved'],
    default: 'request'
  },
  reason: {
    type: String,
    default: ''
  },
  method: {
    type: String,
    enum: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'],
    required: true
  },
  path: {
    type: String,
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
  params: {
    type: mongoose.Schema.Types.Mixed,
    default: null
  },
  // Body keys only — never store sensitive values
  bodyKeys: {
    type: [String],
    default: []
  },
  statusCode: {
    type: Number,
    default: null
  },
  responseTime: {
    type: Number,
    default: null
  }
}, {
  timestamps: true
});

// Index for fast queries
adminAccessLogSchema.index({ createdAt: -1 });
adminAccessLogSchema.index({ adminId: 1, createdAt: -1 });
adminAccessLogSchema.index({ path: 1, createdAt: -1 });
adminAccessLogSchema.index({ eventType: 1, createdAt: -1 });

export default mongoose.model('AdminAccessLog', adminAccessLogSchema);
