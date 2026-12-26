import mongoose from 'mongoose';

const orderSchema = new mongoose.Schema({
  userId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },
  orderNumber: {
    type: String,
    required: true,
    unique: true
  },
  items: [{
    accountId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'GameAccount',
      required: true
    },
    price: {
      type: Number,
      required: true
    }
  }],
  totalAmount: {
    type: Number,
    required: true
  },
  status: {
    type: String,
    enum: ['pending', 'completed', 'cancelled'],
    default: 'pending'
  },
  paymentMethod: {
    type: String,
    enum: ['balance'],
    default: 'balance'
  },
  spinsAwarded: {
    type: Number,
    default: 0
  },
  // IP/device lúc đặt mua — làm mốc đối chiếu khi người dùng xem/copy credentials.
  ipAddress: {
    type: String,
    default: ''
  },
  ipUserAgent: {
    type: String,
    default: ''
  },
  // Trạng thái "đơn này có đang được tính vào DailyStat hay không".
  //
  // Dùng COUNTER (`statsCount`) thay vì boolean thuần vì vòng đời đơn có thể
  // đi qua nhiều lần đổi trạng thái:
  //   completed → cancelled → completed
  // Boolean đơn giản sẽ "kẹt" ở giá trị false sau lần revert và không ghi
  // lại được, còn counter cho phép ghi (tăng) / hoàn tác (giảm) nhiều lần
  // mà vẫn giữ được trạng thái đúng.
  //
  //   statsCount = 0  → chưa tính vào DailyStat
  //   statsCount = 1  → đang được tính
  //
  // `statsRecorded` là cờ boolean cũ, giữ lại cho tương thích dữ liệu đã
  // tồn tại. Luôn được đồng bộ với `statsCount`
  // (statsCount > 0 ⟺ statsRecorded === true).
  statsCount: {
    type: Number,
    default: 0,
    min: 0
  },
  statsRecorded: {
    type: Boolean,
    default: false
  }
}, {
  timestamps: true
});

// Index phục vụ tra cứu tài khoản theo đơn hàng (trang "Tài khoản đã bán").
orderSchema.index({ 'items.accountId': 1 });
orderSchema.index({ createdAt: -1 });

export default mongoose.model('Order', orderSchema);
