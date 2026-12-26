import mongoose from 'mongoose';
import Counter from './Counter.js';

const gameAccountSchema = new mongoose.Schema({
  categoryId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Category',
    required: true
  },
  subcategoryId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Category',
    default: null
  },
  code: {
    type: String,
    unique: true,
    sparse: true,
  },
  title: {
    type: String,
    required: true
  },
  description: {
    type: String,
    default: ''
  },
  username: {
    type: String,
    required: true
  },
  password: {
    type: String,
    required: true
  },
  password2: {
    type: String,
    default: ''
  },
  price: {
    type: Number,
    required: true
  },
  originalPrice: {
    type: Number,
    default: 0
  },
  adminDiscountPercent: {
    type: Number,
    default: 0,
    min: 0,
    max: 100
  },
  images: [{
    type: String
  }],
  teamValue: {
    type: String,
    default: ''
  },
  bp: {
    type: String,
    default: ''
  },
  phone: {
    type: String,
    default: ''
  },
  email: {
    type: String,
    default: ''
  },
  cccd: {
    type: String,
    default: ''
  },
  additionalInfo: {
    type: String,
    default: ''
  },
  isHot: {
    type: Boolean,
    default: false
  },
  status: {
    type: String,
    enum: ['available', 'sold', 'reserved'],
    default: 'available'
  },
  // Kết quả kiểm tra đăng nhập trước khi giao acc. Không lưu credentials hay OTP.
  verificationStatus: {
    type: String,
    enum: ['unchecked', 'ok', 'failed', 'needs_manual', 'manual_ok', 'manual_failed', 'error'],
    default: 'unchecked'
  },
  verificationMethod: {
    type: String,
    enum: ['auto', 'manual'],
    default: null
  },
  verificationNote: {
    type: String,
    default: ''
  },
  lastVerifiedAt: {
    type: Date,
    default: null
  },
  verifiedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    default: null
  },
  soldTo: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    default: null
  },
  soldAt: {
    type: Date,
    default: null
  }
}, {
  timestamps: true
});

// Index phục vụ trang "Tài khoản đã bán" của admin:
// lọc theo trạng thái + sắp xếp theo ngày bán, và tra cứu theo người mua.
gameAccountSchema.index({ status: 1, soldAt: -1 });
gameAccountSchema.index({ soldTo: 1 });

// Index phục vụ trang danh sách tài khoản (public).
// Query lọc theo status (+ categoryId) rồi sort theo createdAt hoặc price.
// Không có index này thì MongoDB phải scan toàn bộ collection rồi sort
// in-memory — rất chậm khi collection lớn.
//
// Lưu ý: index { price: 1 } phục vụ được cả sort tăng lẫn giảm (MongoDB
// duyệt index theo chiều ngược khi cần).
gameAccountSchema.index({ status: 1, createdAt: -1 });
gameAccountSchema.index({ status: 1, price: 1 });
gameAccountSchema.index({ status: 1, categoryId: 1, createdAt: -1 });
gameAccountSchema.index({ status: 1, categoryId: 1, price: 1 });
gameAccountSchema.index({ subcategoryId: 1, status: 1 });
gameAccountSchema.index({ status: 1, verificationStatus: 1 });

// Tự sinh mã cố định "TÀI KHOẢN FO4 #{globalSeq}" khi tạo mới mà không có
// code do admin cung cấp. Sequence lấy từ Counter (atomic $inc) để đảm bảo
// không trùng khi có nhiều request tạo tài khoản đồng thời. Tiền tố "FO4"
// là cố định — không phụ thuộc vào danh mục cha/con hay bất kỳ điều gì
// khác, chỉ cần đánh số tăng dần.
gameAccountSchema.pre('save', async function (next) {
  try {
    if (this.isNew && !this.code) {
      const counter = await Counter.findByIdAndUpdate(
        'accountCode',
        { $inc: { seq: 1 } },
        { upsert: true, new: true }
      );

      this.code = `TÀI KHOẢN FO4 #${counter.seq}`;
    }
    next();
  } catch (err) {
    next(err);
  }
});

export default mongoose.model('GameAccount', gameAccountSchema);
