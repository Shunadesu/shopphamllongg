import express from 'express';
import mongoose from 'mongoose';
import Cart from '../models/Cart.js';
import Order from '../models/Order.js';
import GameAccount from '../models/GameAccount.js';
import User from '../models/User.js';
import { auth } from '../middleware/auth.js';
import { decrypt } from '../utils/encryption.js';
import { getEffectivePrice, applyPromotionPricing } from '../utils/priceCalculator.js';
import { purchaseLimiter, credentialLimiter } from '../middleware/rateLimiter.js';
import { sendPurchaseNotification } from '../services/telegramBot.js';
import { recordOrderCompleted } from '../services/dailyStats.js';
import { getClientIp, shortenUserAgent } from '../utils/clientIp.js';
import { recordCredentialAccess } from '../utils/credentialAccess.js';
import CredentialAccessLog from '../models/CredentialAccessLog.js';

const router = express.Router();

// Buy now - Direct purchase without cart - WITH TRANSACTION + RATE LIMITING
router.post('/buy-now', auth, purchaseLimiter, async (req, res) => {
  const session = await mongoose.startSession();
  session.startTransaction();

  try {
    const { accountId } = req.body;
    const ipAddress = getClientIp(req);
    const ipUserAgent = shortenUserAgent(req.headers?.['user-agent'] || '');

    // Check if account exists and available with lock
    const account = await GameAccount.findOne({
      _id: accountId,
      status: 'available'
    }).session(session);

    if (!account) {
      await session.abortTransaction();
      return res.status(404).json({ message: 'Tài khoản không tồn tại hoặc đã được bán' });
    }

    // Giá thu = giá hiển thị trên UI (đã áp khuyến mãi nếu có).
    const price = await getEffectivePrice(account);

    // Check user balance
    const user = await User.findById(req.user._id).session(session);
    if (user.balance < price) {
      await session.abortTransaction();
      return res.status(400).json({
        message: `Số dư không đủ. Cần ${price.toLocaleString('vi-VN')}đ, hiện có ${user.balance.toLocaleString('vi-VN')}đ`,
        required: price,
        current: user.balance
      });
    }

    // Create order
    const orderNumber = 'ORD' + Date.now();
    const order = new Order({
      userId: req.user._id,
      orderNumber,
      items: [{
        accountId: account._id,
        price
      }],
      totalAmount: price,
      status: 'completed',
      paymentMethod: 'balance',
      ipAddress,
      ipUserAgent
    });

    await order.save({ session });

    // Update user balance and purchase history
    const prevTotalSpent = user.totalSpent || 0;
    user.balance -= price;
    user.totalSpent = prevTotalSpent + price;
    user.purchaseHistory.push(order._id);

    // Spin thưởng CHỈ tính theo nạp tiền (không cộng khi mua hàng)
    order.spinsAwarded = 0;

    await order.save({ session });
    await user.save({ session });

    // Update game account status atomically
    account.status = 'sold';
    account.soldTo = req.user._id;
    account.soldAt = new Date();
    await account.save({ session });

    // Commit transaction
    await session.commitTransaction();

    // === Thống kê: ghi nhận đơn completed (1 đơn, N tài khoản, doanh thu) ===
    recordOrderCompleted(order).catch((err) =>
      console.error('dailyStats recordOrderCompleted error:', err.message)
    );

    // === Telegram: thông báo đơn hàng mới (fire-and-forget, không block response) ===
    try {
      const populatedOrder = await Order.findById(order._id)
        .populate('userId', 'username fullName')
        .populate({
          path: 'items.accountId',
          populate: { path: 'categoryId', select: 'name' }
        })
        .lean();
      sendPurchaseNotification({ order: populatedOrder, ip: ipAddress, userAgent: ipUserAgent }).catch((err) =>
        console.error('Telegram purchase notify error:', err.message)
      );
    } catch (populateErr) {
      console.error('Telegram purchase prep error:', populateErr.message);
    }

    res.json({
      message: 'Mua tài khoản thành công',
      order: {
        _id: order._id,
        orderNumber: order.orderNumber
      },
      newBalance: user.balance,
      spinsAwarded: order.spinsAwarded
    });
  } catch (error) {
    await session.abortTransaction();
    console.error('Buy now error:', error);
    res.status(500).json({ message: 'Lỗi server', error: error.message });
  } finally {
    session.endSession();
  }
});

// Add to cart
router.post('/cart/add', auth, async (req, res) => {
  try {
    const { accountId } = req.body;

    // Check if account exists and available
    const account = await GameAccount.findById(accountId);
    if (!account) {
      return res.status(404).json({ message: 'Tài khoản không tồn tại' });
    }

    if (account.status !== 'available') {
      return res.status(400).json({ message: 'Tài khoản không còn khả dụng' });
    }

    // Find or create cart
    let cart = await Cart.findOne({ userId: req.user._id });
    if (!cart) {
      cart = new Cart({ userId: req.user._id, items: [] });
    }

    // Check if already in cart
    if (cart.items.includes(accountId)) {
      return res.status(400).json({ message: 'Tài khoản đã có trong giỏ hàng' });
    }

    cart.items.push(accountId);
    await cart.save();

    res.json({ message: 'Đã thêm vào giỏ hàng', cart });
  } catch (error) {
    console.error('Add to cart error:', error);
    res.status(500).json({ message: 'Lỗi server', error: error.message });
  }
});

// Get cart
router.get('/cart', auth, async (req, res) => {
  try {
    const cart = await Cart.findOne({ userId: req.user._id })
      .populate({
        path: 'items',
        populate: { path: 'categoryId', select: 'name' }
      });

    if (!cart) {
      return res.json({ items: [] });
    }

    // Filter out sold/unavailable items
    const availableItems = cart.items.filter(item => item && item.status === 'available');

    // Áp giá khuyến mãi để tổng tiền hiển thị trên giỏ hàng / checkout
    // khớp đúng với số tiền server thu khi thanh toán.
    const items = await applyPromotionPricing(availableItems);

    res.json({ items });
  } catch (error) {
    console.error('Get cart error:', error);
    res.status(500).json({ message: 'Lỗi server', error: error.message });
  }
});

// Remove from cart
router.delete('/cart/:accountId', auth, async (req, res) => {
  try {
    const cart = await Cart.findOne({ userId: req.user._id });
    if (!cart) {
      return res.status(404).json({ message: 'Giỏ hàng không tồn tại' });
    }

    cart.items = cart.items.filter(item => item.toString() !== req.params.accountId);
    await cart.save();

    res.json({ message: 'Đã xóa khỏi giỏ hàng' });
  } catch (error) {
    console.error('Remove from cart error:', error);
    res.status(500).json({ message: 'Lỗi server', error: error.message });
  }
});

// Checkout - WITH TRANSACTION + RATE LIMITING
router.post('/checkout', auth, purchaseLimiter, async (req, res) => {
  const session = await mongoose.startSession();
  session.startTransaction();

  try {
    const ipAddress = getClientIp(req);
    const ipUserAgent = shortenUserAgent(req.headers?.['user-agent'] || '');
    const cart = await Cart.findOne({ userId: req.user._id })
      .populate('items')
      .session(session);

    if (!cart || cart.items.length === 0) {
      await session.abortTransaction();
      return res.status(400).json({ message: 'Giỏ hàng trống' });
    }

    // Check if all items are available
    const unavailableItems = cart.items.filter(item => item.status !== 'available');
    if (unavailableItems.length > 0) {
      await session.abortTransaction();
      return res.status(400).json({ 
        message: 'Một số tài khoản không còn khả dụng',
        unavailableItems: unavailableItems.map(i => i.title)
      });
    }

    // Calculate total — giá thu = giá hiển thị (đã áp khuyến mãi nếu có).
    const pricedItems = await Promise.all(
      cart.items.map(async (item) => ({
        item,
        price: await getEffectivePrice(item),
      }))
    );
    const totalAmount = pricedItems.reduce((sum, x) => sum + x.price, 0);

    // Check user balance
    const user = await User.findById(req.user._id).session(session);
    if (user.balance < totalAmount) {
      await session.abortTransaction();
      return res.status(400).json({ 
        message: `Số dư không đủ. Bạn cần ${totalAmount.toLocaleString('vi-VN')}đ, hiện có ${user.balance.toLocaleString('vi-VN')}đ`,
        required: totalAmount,
        current: user.balance
      });
    }

    // Create order
    const orderNumber = 'ORD' + Date.now();
    const orderItems = pricedItems.map(({ item, price }) => ({
      accountId: item._id,
      price
    }));

    const order = new Order({
      userId: req.user._id,
      orderNumber,
      items: orderItems,
      totalAmount,
      status: 'completed',
      paymentMethod: 'balance',
      ipAddress,
      ipUserAgent
    });

    await order.save({ session });

    // Update user balance and totalSpent
    const prevTotalSpent = user.totalSpent || 0;
    user.balance -= totalAmount;
    user.totalSpent = prevTotalSpent + totalAmount;
    user.purchaseHistory.push(order._id);

    // Spin thưởng CHỈ tính theo nạp tiền (không cộng khi mua hàng)
    order.spinsAwarded = 0;

    await order.save({ session });
    await user.save({ session });

    // Update game accounts status atomically
    for (const item of cart.items) {
      await GameAccount.findByIdAndUpdate(
        item._id,
        {
          $set: {
            status: 'sold',
            soldTo: req.user._id,
            soldAt: new Date()
          }
        },
        { session }
      );
    }

    // Clear cart
    cart.items = [];
    await cart.save({ session });

    // Commit transaction
    await session.commitTransaction();

    // === Thống kê: ghi nhận đơn completed (1 đơn, N tài khoản, doanh thu) ===
    recordOrderCompleted(order).catch((err) =>
      console.error('dailyStats recordOrderCompleted error:', err.message)
    );

    // Populate order for response (outside transaction) — KHÔNG trả credentials
    await order.populate({
      path: 'items.accountId',
      select: 'title code images categoryId price bp teamValue additionalInfo',
      populate: { path: 'categoryId', select: 'name' }
    });

    // === Telegram: thông báo đơn hàng mới (fire-and-forget) ===
    // order đã populated items.accountId; populate thêm user để hiện tên người mua
    try {
      await order.populate('userId', 'username fullName');
      sendPurchaseNotification({ order: order.toObject(), ip: ipAddress, userAgent: ipUserAgent }).catch((err) =>
        console.error('Telegram purchase notify error:', err.message)
      );
    } catch (populateErr) {
      console.error('Telegram purchase prep error:', populateErr.message);
    }

    res.json({ 
      message: 'Thanh toán thành công!',
      order,
      newBalance: user.balance,
      spinsAwarded: order.spinsAwarded
    });
  } catch (error) {
    await session.abortTransaction();
    console.error('Checkout error:', error);
    res.status(500).json({ message: 'Lỗi server', error: error.message });
  } finally {
    session.endSession();
  }
});

// Gắn cờ hasCredentials cho từng item mà không trả username mã hoá xuống client.
function toOrdersWithCredentialFlag(orders) {
  return orders.map((order) => {
    const obj = typeof order.toObject === 'function' ? order.toObject() : order;
    if (Array.isArray(obj.items)) {
      obj.items = obj.items.map((item) => {
        if (!item.accountId) return item;
        const account = { ...item.accountId, hasCredentials: Boolean(item.accountId.username) };
        delete account.username;
        return { ...item, accountId: account };
      });
    }
    return obj;
  });
}

// Get user orders
router.get('/', auth, async (req, res) => {
  try {
    const orders = await Order.find({ userId: req.user._id })
      .populate({
        path: 'items.accountId',
        select: 'title images code categoryId bp teamValue additionalInfo username',
        populate: { path: 'categoryId', select: 'name' }
      })
      .sort({ createdAt: -1 });

    res.json(toOrdersWithCredentialFlag(orders));
  } catch (error) {
    console.error('Get orders error:', error);
    res.status(500).json({ message: 'Lỗi server', error: error.message });
  }
});

// Get purchased accounts (chỉ metadata — credentials chỉ giải mã khi bấm Hiện/Copy)
router.get('/purchased-accounts', auth, async (req, res) => {
  try {
    const orders = await Order.find({
      userId: req.user._id,
      status: 'completed'
    })
      .populate({
        path: 'items.accountId',
        select: 'title images code categoryId bp teamValue additionalInfo username',
        populate: { path: 'categoryId', select: 'name' }
      })
      .sort({ createdAt: -1 });

    // Flatten items: each account is a row with order metadata + account object
    const purchasedAccounts = [];
    for (const order of orders) {
      for (const item of order.items) {
        if (!item.accountId) continue;
        const acc = item.accountId;
        purchasedAccounts.push({
          orderId: order._id.toString(),
          orderNumber: order.orderNumber,
          orderDate: order.createdAt,
          price: item.price,
          account: {
            _id: acc._id,
            code: acc.code || '',
            title: acc.title,
            images: acc.images || [],
            categoryId: acc.categoryId ? { name: acc.categoryId.name } : {},
            hasCredentials: Boolean(acc.username),
            bp: acc.bp || '',
            teamValue: acc.teamValue || '',
            additionalInfo: acc.additionalInfo || '',
          },
        });
      }
    }

    res.json(purchasedAccounts);
  } catch (error) {
    console.error('Get purchased accounts error:', error);
    res.status(500).json({ message: 'Lỗi server', error: error.message });
  }
});

// Lịch sử đọc credentials của chính người dùng (để tự kiểm tra truy cập lạ)
router.get('/credential-logs', auth, async (req, res) => {
  try {
    const page = Math.max(1, parseInt(req.query.page) || 1);
    const limit = Math.min(50, Math.max(1, parseInt(req.query.limit) || 20));
    const skip = (page - 1) * limit;

    const [logs, total] = await Promise.all([
      CredentialAccessLog.find({ userId: req.user._id, action: { $in: ['reveal', 'copy'] } })
        .populate('accountId', 'code title')
        .populate('orderId', 'orderNumber')
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      CredentialAccessLog.countDocuments({ userId: req.user._id, action: { $in: ['reveal', 'copy'] } }),
    ]);

    res.json({
      logs: logs.map((log) => ({
        _id: log._id,
        action: log.action,
        ip: log.ip,
        userAgent: log.userAgent,
        isNewIp: log.isNewIp,
        createdAt: log.createdAt,
        accountCode: log.accountId?.code || '',
        accountTitle: log.accountId?.title || '(không tên)',
        orderNumber: log.orderId?.orderNumber || '',
      })),
      pagination: { page, limit, total, pages: Math.ceil(total / limit) },
    });
  } catch (error) {
    console.error('Get credential logs error:', error);
    res.status(500).json({ message: 'Lỗi server', error: error.message });
  }
});

// Giải mã và trả credentials của ĐÚNG 1 tài khoản khi người dùng bấm Hiện/Copy.
// Mỗi lượt đều ghi CredentialAccessLog; IP mới thì báo Telegram (cùng IP thì bỏ qua).
router.post('/:orderId/accounts/:accountId/credential', auth, credentialLimiter, async (req, res) => {
  try {
    const { orderId, accountId } = req.params;
    const action = req.body?.action === 'copy' ? 'copy' : 'reveal';

    if (!mongoose.Types.ObjectId.isValid(orderId) || !mongoose.Types.ObjectId.isValid(accountId)) {
      return res.status(400).json({ message: 'Thông tin đơn hoặc tài khoản không hợp lệ' });
    }

    const order = await Order.findOne({
      _id: orderId,
      userId: req.user._id,
      status: 'completed',
      'items.accountId': accountId,
    });

    if (!order) {
      return res.status(404).json({ message: 'Không tìm thấy tài khoản trong đơn hàng của bạn' });
    }

    const account = await GameAccount.findById(accountId).select('username password password2 code title');
    if (!account) {
      return res.status(404).json({ message: 'Tài khoản không tồn tại' });
    }

    const { isNewIp } = await recordCredentialAccess({
      req,
      user: req.user,
      order,
      account,
      action,
    });

    res.json({
      code: account.code || '',
      username: account.username ? decrypt(account.username) : '',
      password: account.password ? decrypt(account.password) : '',
      password2: account.password2 ? decrypt(account.password2) : '',
      isNewIp,
    });
  } catch (error) {
    console.error('Get single account credential error:', error);
    res.status(500).json({ message: 'Lỗi server', error: error.message });
  }
});

// Get order by ID
router.get('/:id', auth, async (req, res) => {
  try {
    const order = await Order.findOne({ 
      _id: req.params.id,
      userId: req.user._id 
    }).populate({
      path: 'items.accountId',
      select: 'title images code categoryId bp teamValue additionalInfo username',
      populate: { path: 'categoryId' }
    });

    if (!order) {
      return res.status(404).json({ message: 'Đơn hàng không tồn tại' });
    }

    res.json(toOrdersWithCredentialFlag([order])[0]);
  } catch (error) {
    console.error('Get order error:', error);
    res.status(500).json({ message: 'Lỗi server', error: error.message });
  }
});

export default router;
