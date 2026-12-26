import express from 'express';
import mongoose from 'mongoose';
import Category from '../models/Category.js';
import GameAccount from '../models/GameAccount.js';
import Order from '../models/Order.js';
import User from '../models/User.js';
import DepositRequest from '../models/DepositRequest.js';
import BankAccount from '../models/BankAccount.js';
import Slider from '../models/Slider.js';
import Notification from '../models/Notification.js';
import SiteSetting from '../models/SiteSetting.js';
import FrontendCache from '../models/FrontendCache.js';
import SpinReward from '../models/SpinReward.js';
import SpinHistory from '../models/SpinHistory.js';
import AdminAccessLog from '../models/AdminAccessLog.js';
import WebhookLog from '../models/WebhookLog.js';
import CredentialAccessLog from '../models/CredentialAccessLog.js';
import { adminAuth } from '../middleware/auth.js';
import { verifyLimiter } from '../middleware/rateLimiter.js';
import { encrypt, decrypt } from '../utils/encryption.js';
import { getClientIp, shortenUserAgent } from '../utils/clientIp.js';
import { parseAllowedIps, checkAdminIpAccess, MAX_ALLOWED_IPS } from '../utils/ipAccess.js';
import { calculateSpinsAwarded } from '../utils/spinLogic.js';
import { recordOrderCompleted, revertOrderStats, recordDepositApproved } from '../services/dailyStats.js';
import { recordCredentialAccess, logAdminCredentialViews } from '../utils/credentialAccess.js';
import { verifyAccountByBrowser } from '../services/accountVerifier.js';
import { notifyAccountVerification } from '../services/telegramBot.js';

const router = express.Router();

// ==================== DASHBOARD ====================

// Get dashboard stats
const getDashboardStats = async (req, res) => {
  try {
    const totalRevenue = await Order.aggregate([
      { $match: { status: 'completed' } },
      { $group: { _id: null, total: { $sum: '$totalAmount' } } }
    ]);

    const totalOrders = await Order.countDocuments({ status: 'completed' });
    const totalUsers = await User.countDocuments({ role: 'user' });
    const availableAccounts = await GameAccount.countDocuments({ status: 'available' });

    // Orders by status
    const completedOrders = await Order.countDocuments({ status: 'completed' });
    const pendingOrders = await Order.countDocuments({ status: 'pending' });
    const cancelledOrders = await Order.countDocuments({ status: 'cancelled' });

    // Today's stats
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const todayRevenue = await Order.aggregate([
      {
        $match: {
          status: 'completed',
          createdAt: { $gte: today }
        }
      },
      { $group: { _id: null, total: { $sum: '$totalAmount' } } }
    ]);

    const todayOrders = await Order.countDocuments({
      status: 'completed',
      createdAt: { $gte: today }
    });

    res.json({
      totalRevenue: totalRevenue[0]?.total || 0,
      totalOrders,
      totalUsers,
      availableAccounts,
      todayRevenue: todayRevenue[0]?.total || 0,
      todayOrders,
      completedOrders,
      pendingOrders,
      cancelledOrders
    });
  } catch (error) {
    console.error('Get dashboard stats error:', error);
    res.status(500).json({ message: 'Lỗi server', error: error.message });
  }
};

router.get('/dashboard/stats', adminAuth, getDashboardStats);
router.get('/stats', adminAuth, getDashboardStats);

// Get revenue chart data
router.get('/dashboard/revenue-chart', adminAuth, async (req, res) => {
  try {
    const { days = 7 } = req.query;
    const daysAgo = new Date();
    daysAgo.setDate(daysAgo.getDate() - parseInt(days));

    const revenueData = await Order.aggregate([
      {
        $match: {
          status: 'completed',
          createdAt: { $gte: daysAgo }
        }
      },
      {
        $group: {
          _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } },
          revenue: { $sum: '$totalAmount' },
          orders: { $sum: 1 }
        }
      },
      { $sort: { _id: 1 } }
    ]);

    res.json(revenueData);
  } catch (error) {
    console.error('Get revenue chart error:', error);
    res.status(500).json({ message: 'Lỗi server', error: error.message });
  }
});

// Get top categories
router.get('/dashboard/top-categories', adminAuth, async (req, res) => {
  try {
    const topCategories = await Order.aggregate([
      { $match: { status: 'completed' } },
      { $unwind: '$items' },
      {
        $lookup: {
          from: 'gameaccounts',
          localField: 'items.accountId',
          foreignField: '_id',
          as: 'account'
        }
      },
      { $unwind: '$account' },
      {
        $lookup: {
          from: 'categories',
          localField: 'account.categoryId',
          foreignField: '_id',
          as: 'category'
        }
      },
      { $unwind: '$category' },
      {
        $group: {
          _id: '$category._id',
          name: { $first: '$category.name' },
          count: { $sum: 1 },
          revenue: { $sum: '$items.price' }
        }
      },
      { $sort: { revenue: -1 } },
      { $limit: 5 }
    ]);

    res.json(topCategories);
  } catch (error) {
    console.error('Get top categories error:', error);
    res.status(500).json({ message: 'Lỗi server', error: error.message });
  }
});

// Get recent orders
router.get('/dashboard/recent-orders', adminAuth, async (req, res) => {
  try {
    const recentOrders = await Order.find()
      .populate('userId', 'fullName username')
      .sort({ createdAt: -1 })
      .limit(10);

    res.json(recentOrders);
  } catch (error) {
    console.error('Get recent orders error:', error);
    res.status(500).json({ message: 'Lỗi server', error: error.message });
  }
});

// ==================== CATEGORIES ====================

// Get all categories (admin) - with subcategories
router.get('/categories', adminAuth, async (req, res) => {
  try {
    const categories = await Category.find().sort({ order: 1 });
    
    // Phân tách categories gốc và subcategories
    const parentCategories = categories.filter(c => !c.parentId);
    const subcategoriesMap = {};
    
    categories.forEach(cat => {
      if (cat.parentId) {
        const parentId = cat.parentId.toString();
        if (!subcategoriesMap[parentId]) {
          subcategoriesMap[parentId] = [];
        }
        subcategoriesMap[parentId].push(cat);
      }
    });
    
    // Gắn subcategories vào mỗi category gốc
    const result = parentCategories.map(cat => {
      const catObj = cat.toObject();
      catObj.subcategories = subcategoriesMap[cat._id.toString()] || [];
      return catObj;
    });
    
    res.json(result);
  } catch (error) {
    res.status(500).json({ message: 'Lỗi server', error: error.message });
  }
});

// Get category by ID
router.get('/categories/:id', adminAuth, async (req, res) => {
  try {
    const category = await Category.findById(req.params.id);
    if (!category) {
      return res.status(404).json({ message: 'Danh mục không tồn tại' });
    }
    res.json(category);
  } catch (error) {
    res.status(500).json({ message: 'Lỗi server', error: error.message });
  }
});

// Create category
router.post('/categories', adminAuth, async (req, res) => {
  try {
    // Sanitize: convert empty string to null
    if (req.body.parentId !== undefined && req.body.parentId !== null && req.body.parentId.trim() === '') {
      req.body.parentId = null;
    }
    const category = new Category(req.body);
    await category.save();
    res.status(201).json(category);
  } catch (error) {
    res.status(500).json({ message: 'Lỗi server', error: error.message });
  }
});

// Update category
router.put('/categories/:id', adminAuth, async (req, res) => {
  try {
    // Sanitize: convert empty string to null (allow clearing parentId)
    if (req.body.parentId !== undefined && req.body.parentId !== null && req.body.parentId.trim() === '') {
      req.body.parentId = null;
    }
    const category = await Category.findByIdAndUpdate(
      req.params.id,
      req.body,
      { returnDocument: 'after' }
    );
    if (!category) {
      return res.status(404).json({ message: 'Danh mục không tồn tại' });
    }
    res.json(category);
  } catch (error) {
    res.status(500).json({ message: 'Lỗi server', error: error.message });
  }
});

// Delete category (and its subcategories)
router.delete('/categories/:id', adminAuth, async (req, res) => {
  try {
    const category = await Category.findById(req.params.id);
    
    if (!category) {
      return res.status(404).json({ message: 'Danh mục không tồn tại' });
    }
    
    // Xóa các subcategories của category này
    await Category.deleteMany({ parentId: req.params.id });
    
    // Xóa category
    await Category.findByIdAndDelete(req.params.id);
    
    res.json({ message: 'Đã xóa danh mục và các danh mục con' });
  } catch (error) {
    res.status(500).json({ message: 'Lỗi server', error: error.message });
  }
});

// ==================== GAME ACCOUNTS ====================

// Get all accounts (admin)
router.get('/accounts', adminAuth, async (req, res) => {
  try {
    const { category, subcategory, status, search, page = 1, limit = 20 } = req.query;
    const query = {};

    if (category) query.categoryId = category;
    if (subcategory) query.subcategoryId = subcategory;
    if (status) query.status = status;

    // Tìm kiếm theo mã / tiêu đề / mô tả.
    // (username/password được mã hóa nên không search được theo plaintext)
    if (search) {
      const rx = new RegExp(String(search).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      query.$or = [{ code: rx }, { title: rx }, { description: rx }];
    }

    const skip = (parseInt(page) - 1) * parseInt(limit);

    const [accounts, total] = await Promise.all([
      GameAccount.find(query)
        .populate('categoryId', 'name')
        .populate('subcategoryId', 'name')
        .populate('soldTo', 'fullName username')
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(parseInt(limit)),
      GameAccount.countDocuments(query),
    ]);

    // Decrypt credentials for display
    const accountsWithDecrypted = accounts.map(acc => {
      const accObj = acc.toObject();
      accObj.username = decrypt(accObj.username);
      accObj.password = decrypt(accObj.password);
      // Only decrypt password2 if it exists and is not empty
      accObj.password2 = accObj.password2 ? decrypt(accObj.password2) : '';
      // Create loginInfo for frontend compatibility
      accObj.loginInfo = `Username: ${accObj.username}\nPassword: ${accObj.password}${accObj.password2 ? `\nPassword 2: ${accObj.password2}` : ''}`;
      // Map categoryId to category for frontend compatibility
      accObj.category = accObj.categoryId;
      // Map subcategoryId to subcategory for frontend compatibility
      accObj.subcategory = accObj.subcategoryId;
      // Add thumbnail (first image)
      accObj.thumbnail = accObj.images?.[0] || null;
      return accObj;
    });

    logAdminCredentialViews(req, req.user._id, accountsWithDecrypted.map((a) => ({ _id: a._id })));

    res.json({
      accounts: accountsWithDecrypted,
      pagination: {
        page: parseInt(page),
        limit: parseInt(limit),
        total,
        pages: Math.ceil(total / parseInt(limit))
      }
    });
  } catch (error) {
    console.error('Get accounts error:', error);
    res.status(500).json({ message: 'Lỗi server', error: error.message });
  }
});

// Create account
router.post('/accounts', adminAuth, async (req, res) => {
  try {
    const { loginInfo, originalPrice, adminDiscountPercent, ...restData } = req.body;
    
    // Parse loginInfo to extract username, password, and password2
    let username = '';
    let password = '';
    let password2 = '';
    
    if (loginInfo) {
      const lines = loginInfo.split('\n');
      lines.forEach(line => {
        const lowerLine = line.toLowerCase();
        if (lowerLine.includes('username:') || lowerLine.includes('user:')) {
          const match = line.match(/(?:username|user)[:\s]*([^\n|]+)/i);
          if (match) username = match[1].trim();
        }
        if (lowerLine.includes('password 2:') || lowerLine.includes('pass2:') || lowerLine.includes('password2:')) {
          const match = line.match(/(?:password\s*2|pass2|password2)[:\s]*([^\n|]+)/i);
          if (match) password2 = match[1].trim();
        } else if (lowerLine.includes('password:') || lowerLine.includes('pass:')) {
          const match = line.match(/(?:password|pass)[:\s]*([^\n|]+)/i);
          if (match) password = match[1].trim();
        }
      });
      
      // If still empty, try to get from line format "user:pass"
      if (!username || !password) {
        const simpleFormat = loginInfo.match(/^([^\n:]+):([^\n]+)$/);
        if (simpleFormat) {
          username = username || simpleFormat[1];
          password = password || simpleFormat[2];
        }
      }
    }

    // Tính giá bán từ giá gốc và % giảm giá
    let finalPrice = restData.price;
    let finalOriginalPrice = originalPrice || 0;
    let finalDiscountPercent = adminDiscountPercent || 0;

    if (originalPrice && adminDiscountPercent !== undefined) {
      // Có giá gốc và % giảm → tính giá bán tự động
      finalPrice = Math.round(originalPrice * (1 - adminDiscountPercent / 100));
      finalOriginalPrice = originalPrice;
      finalDiscountPercent = adminDiscountPercent;
    } else if (originalPrice && !restData.price) {
      // Chỉ có giá gốc, không có discount → giá bán = giá gốc
      finalPrice = originalPrice;
      finalOriginalPrice = originalPrice;
      finalDiscountPercent = 0;
    } else if (restData.price && !originalPrice) {
      // Chỉ có giá bán, không có giá gốc → giá gốc = giá bán
      finalPrice = restData.price;
      finalOriginalPrice = restData.price;
      finalDiscountPercent = 0;
    }
    
    const accountData = {
      ...restData,
      categoryId: restData.category || restData.categoryId,
      username: encrypt(username || 'N/A'),
      password: encrypt(password || 'N/A'),
      password2: password2 ? encrypt(password2) : '',
      price: finalPrice,
      originalPrice: finalOriginalPrice,
      adminDiscountPercent: finalDiscountPercent
    };

    // Nếu admin không cung cấp code, để cho pre-save hook tự sinh
    // mã cố định "TÀI KHOẢN {categoryName} #{seq}". Nếu admin cung cấp
    // code rỗng chuỗi thì xóa trường để hook xử lý.
    if (typeof restData.code === 'string' && restData.code.trim() !== '') {
      accountData.code = restData.code.trim();
    } else {
      delete accountData.code;
    }

    // Chuẩn hóa: nếu admin không nhập phone/email/cccd (rỗng hoặc
    // toàn khoảng trắng) thì lưu "Trắng" để hiển thị rõ ràng trên admin.
    for (const field of ['phone', 'email', 'cccd']) {
      const v = accountData[field];
      if (v === undefined || v === null || String(v).trim() === '') {
        accountData[field] = 'Trắng';
      }
    }

    delete accountData.category;

    const account = new GameAccount(accountData);
    await account.save();

    // Populate category for response
    await account.populate('categoryId', 'name');

    // Build response with category for frontend compatibility
    const accountObj = account.toObject();
    accountObj.category = accountObj.categoryId;
    // Decrypt for response
    accountObj.username = decrypt(accountObj.username);
    accountObj.password = decrypt(accountObj.password);
    accountObj.password2 = accountObj.password2 ? decrypt(accountObj.password2) : '';

    res.status(201).json(accountObj);

    // Kiểm tra đăng nhập nền sau khi tạo acc; kết quả được báo qua Telegram.
    // Chạy fire-and-forget để không làm chậm response tạo tài khoản.
    verifyAccountByBrowser(account)
      .then((result) => persistAccountVerification({
        account,
        result,
        method: 'auto',
        admin: req.user,
        req,
      }))
      .catch((err) => console.error('[Verify] create-account auto check failed:', err.message));
  } catch (error) {
    console.error('Create account error:', error);
    res.status(500).json({ message: 'Lỗi server', error: error.message });
  }
});

/**
 * Lưu kết quả kiểm tra đăng nhập vào GameAccount, ghi audit và báo Telegram.
 * Không lưu/gửi credentials — chỉ lưu trạng thái, lý do, thời gian và người thực hiện.
 */
async function persistAccountVerification({ account, result, method, admin = null, req }) {
  const status = result?.status || 'error';
  account.verificationStatus = status;
  account.verificationMethod = method;
  account.verificationNote = String(result?.reason || '').slice(0, 500);
  account.lastVerifiedAt = new Date();
  account.verifiedBy = admin?._id || null;

  console.log(`[Verify][${account.code || account._id}] Lưu kết quả: ${status} | ${method} | ${String(account.verificationNote || '').slice(0, 200)}`);

  // Tránh lỗi cast khi document đang ở trạng thái populated (sau khi tạo acc).
  account.depopulate('categoryId');
  await account.save();
  await account.populate('categoryId', 'name');

  await CredentialAccessLog.create({
    accountId: account._id,
    adminId: admin?._id || null,
    userId: null,
    action: 'verify',
    ip: getClientIp(req),
    userAgent: shortenUserAgent(req.headers?.['user-agent'] || ''),
    isNewIp: false,
  });

  try {
    await notifyAccountVerification({
      account,
      result,
      method,
      admin,
    });
  } catch (err) {
    console.error('[Verify] Telegram notify failed:', err.message);
  }

  return {
    verificationStatus: status,
    verificationNote: account.verificationNote,
    verificationMethod: method,
    lastVerifiedAt: account.lastVerifiedAt,
  };
}

// Kiểm tra đăng nhập tự động 1 tài khoản kho (Playwright), báo kết quả qua Telegram.
router.post('/accounts/:id/verify', adminAuth, verifyLimiter, async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ message: 'ID tài khoản không hợp lệ' });
    }
    const account = await GameAccount.findById(req.params.id);
    if (!account) {
      return res.status(404).json({ message: 'Tài khoản không tồn tại' });
    }

    const result = await verifyAccountByBrowser(account);
    const summary = await persistAccountVerification({
      account,
      result,
      method: 'auto',
      admin: req.user,
      req,
    });

    res.json({
      message: result.status === 'needs_manual'
        ? 'Cần xác minh thủ công; đã báo Telegram'
        : 'Đã kiểm tra đăng nhập; kết quả đã báo Telegram',
      ...summary,
      durationMs: result.durationMs,
    });
  } catch (error) {
    console.error('Verify account error:', error.message);
    res.status(500).json({ message: 'Lỗi khi kiểm tra tài khoản', error: error.message });
  }
});

// Admin xác nhận thủ công kết quả đăng nhập khi tự động gặp CAPTCHA/OTP.
router.post('/accounts/:id/verify/manual', adminAuth, verifyLimiter, async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ message: 'ID tài khoản không hợp lệ' });
    }
    const { outcome, note = '' } = req.body || {};
    if (!['ok', 'failed'].includes(outcome)) {
      return res.status(400).json({ message: 'outcome phải là "ok" hoặc "failed"' });
    }
    const account = await GameAccount.findById(req.params.id);
    if (!account) {
      return res.status(404).json({ message: 'Tài khoản không tồn tại' });
    }

    const result = {
      status: outcome === 'ok' ? 'manual_ok' : 'manual_failed',
      reason: String(note || '').trim() ||
        (outcome === 'ok' ? 'Admin xác nhận đăng nhập thành công' : 'Admin xác nhận đăng nhập thất bại'),
    };

    const summary = await persistAccountVerification({
      account,
      result,
      method: 'manual',
      admin: req.user,
      req,
    });

    res.json({
      message: 'Đã lưu kết quả xác nhận thủ công; đã báo Telegram',
      ...summary,
    });
  } catch (error) {
    console.error('Manual verify account error:', error.message);
    res.status(500).json({ message: 'Lỗi khi lưu kết quả kiểm tra', error: error.message });
  }
});

// Update account
router.put('/accounts/:id', adminAuth, async (req, res) => {
  try {
    const { loginInfo, originalPrice, adminDiscountPercent, ...restData } = req.body;
    
    const updateData = { ...restData };
    
    // Parse loginInfo to extract username, password, and password2 if provided
    if (loginInfo) {
      let username = '';
      let password = '';
      let password2 = '';
      
      const lines = loginInfo.split('\n');
      lines.forEach(line => {
        const lowerLine = line.toLowerCase();
        if (lowerLine.includes('username:') || lowerLine.includes('user:')) {
          const match = line.match(/(?:username|user)[:\s]*([^\n|]+)/i);
          if (match) username = match[1].trim();
        }
        if (lowerLine.includes('password 2:') || lowerLine.includes('pass2:') || lowerLine.includes('password2:')) {
          const match = line.match(/(?:password\s*2|pass2|password2)[:\s]*([^\n|]+)/i);
          if (match) password2 = match[1].trim();
        } else if (lowerLine.includes('password:') || lowerLine.includes('pass:')) {
          const match = line.match(/(?:password|pass)[:\s]*([^\n|]+)/i);
          if (match) password = match[1].trim();
        }
      });
      
      // Encrypt credentials before saving
      if (username) updateData.username = encrypt(username);
      if (password) updateData.password = encrypt(password);
      if (password2) updateData.password2 = encrypt(password2);
    }

    // Tính giá bán từ giá gốc và % giảm giá
    if (originalPrice !== undefined) {
      updateData.originalPrice = originalPrice;
    }
    
    if (adminDiscountPercent !== undefined) {
      updateData.adminDiscountPercent = adminDiscountPercent;
    }

    // Nếu có cả originalPrice và adminDiscountPercent, tính lại price
    if (originalPrice !== undefined && adminDiscountPercent !== undefined) {
      updateData.price = Math.round(originalPrice * (1 - adminDiscountPercent / 100));
    } else if (originalPrice !== undefined && updateData.adminDiscountPercent !== undefined) {
      // Có originalPrice mới, dùng discount cũ
      const account = await GameAccount.findById(req.params.id);
      const discount = account?.adminDiscountPercent || 0;
      updateData.price = Math.round(originalPrice * (1 - discount / 100));
    } else if (adminDiscountPercent !== undefined && updateData.originalPrice !== undefined) {
      // Có discount mới, dùng originalPrice cũ
      const account = await GameAccount.findById(req.params.id);
      const origPrice = account?.originalPrice || account?.price || 0;
      updateData.price = Math.round(origPrice * (1 - adminDiscountPercent / 100));
    }
    
    // Map category to categoryId for database compatibility
    if (updateData.category) {
      updateData.categoryId = updateData.category;
      delete updateData.category;
    }

    const account = await GameAccount.findByIdAndUpdate(
      req.params.id,
      updateData,
      { returnDocument: 'after' }
    ).populate('categoryId', 'name');

    // Build response with category for frontend compatibility
    const accountObj = account ? account.toObject() : null;
    if (accountObj) {
      accountObj.category = accountObj.categoryId;
      // Decrypt credentials for response
      accountObj.username = decrypt(accountObj.username);
      accountObj.password = decrypt(accountObj.password);
      accountObj.password2 = accountObj.password2 ? decrypt(accountObj.password2) : '';
    }

    res.json(accountObj);
  } catch (error) {
    console.error('Update account error:', error);
    res.status(500).json({ message: 'Lỗi server', error: error.message });
  }
});

// Get single account by ID (admin) - with decrypted credentials
router.get('/accounts/:id', adminAuth, async (req, res) => {
  try {
    const account = await GameAccount.findById(req.params.id)
      .populate('categoryId', 'name')
      .populate('subcategoryId', 'name');

    if (!account) {
      return res.status(404).json({ message: 'Tài khoản không tồn tại' });
    }

    const accountObj = account.toObject();

    // Decrypt credentials
    accountObj.username = decrypt(accountObj.username);
    accountObj.password = decrypt(accountObj.password);
    // Only decrypt password2 if it exists and is not empty
    accountObj.password2 = accountObj.password2 ? decrypt(accountObj.password2) : '';

    // Create loginInfo for frontend
    accountObj.loginInfo = `Username: ${accountObj.username}\nPassword: ${accountObj.password}${accountObj.password2 ? `\nPassword 2: ${accountObj.password2}` : ''}`;

    logAdminCredentialViews(req, req.user._id, [{ _id: accountObj._id }]);

    // Map categoryId to category for frontend compatibility
    accountObj.category = accountObj.categoryId;
    // Map subcategoryId to subcategory for frontend compatibility
    accountObj.subcategory = accountObj.subcategoryId;

    res.json(accountObj);
  } catch (error) {
    console.error('Get account error:', error);
    res.status(500).json({ message: 'Lỗi server', error: error.message });
  }
});

// Delete account
router.delete('/accounts/:id', adminAuth, async (req, res) => {
  try {
    await GameAccount.findByIdAndDelete(req.params.id);
    res.json({ message: 'Đã xóa tài khoản' });
  } catch (error) {
    res.status(500).json({ message: 'Lỗi server', error: error.message });
  }
});

// Toggle hot status
router.put('/accounts/:id/toggle-hot', adminAuth, async (req, res) => {
  try {
    const account = await GameAccount.findById(req.params.id);
    if (!account) {
      return res.status(404).json({ message: 'Tài khoản không tồn tại' });
    }
    account.isHot = !account.isHot;
    await account.save();
    res.json({ message: account.isHot ? 'Đã đánh dấu Hot' : 'Đã bỏ đánh dấu Hot', account });
  } catch (error) {
    res.status(500).json({ message: 'Lỗi server', error: error.message });
  }
});

// ==================== SOLD ACCOUNTS ====================
// Theo dõi các tài khoản game đã bán: ai đã mua, thông tin acc, ngày bán,
// bộ lọc đầy đủ và dữ liệu thống kê.

// Escape các ký tự đặc biệt của regex để search không bị lỗi cú pháp.
const escapeRegex = (str = '') => String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Chuẩn hóa ngày từ input <input type="date"> ("2026-10-29") thành Date.
// endOfDay = true -> lấy hết ngày (23:59:59.999).
const parseDateFilter = (value, endOfDay = false) => {
  if (!value) return null;
  const date = endOfDay
    ? new Date(`${value}T23:59:59.999`)
    : new Date(`${value}T00:00:00.000`);
  return Number.isNaN(date.getTime()) ? null : date;
};

// Cast chuỗi ID sang ObjectId.
// Bắt buộc: aggregate() KHÔNG tự cast kiểu như find() nên nếu để nguyên string
// thì field categoryId (ObjectId) sẽ không bao giờ match được.
const toObjectId = (value) => {
  if (!value) return null;
  if (value instanceof mongoose.Types.ObjectId) return value;
  return mongoose.Types.ObjectId.isValid(value)
    ? new mongoose.Types.ObjectId(value)
    : null;
};

// Pipeline dùng chung cho cả list và stats.
// Gom tài khoản đã bán từ 2 nguồn:
//   - order: mua trực tiếp (đơn hàng) -> GameAccount.soldTo + soldAt
//   - spin : trúng xổ số -> không có soldTo (bug field "buyer" ngoài schema)
//             nên lấy người mua qua SpinHistory.userId
const buildSoldAccountPipeline = (filters = {}) => {
  const {
    search = '',
    category = '',
    subcategory = '',
    from = null,
    to = null,
    minPrice = null,
    maxPrice = null,
    source = 'all',
  } = filters;

  const match = { status: 'sold' };

  const categoryId = toObjectId(category);
  const subcategoryId = toObjectId(subcategory);
  if (categoryId) match.categoryId = categoryId;
  if (subcategoryId) match.subcategoryId = subcategoryId;

  if (minPrice !== null || maxPrice !== null) {
    match.price = {};
    if (minPrice !== null) match.price.$gte = minPrice;
    if (maxPrice !== null) match.price.$lte = maxPrice;
  }

  const pipeline = [{ $match: match }];

  // Đơn hàng liên quan (chỉ lấy đơn hoàn thành)
  pipeline.push({
    $lookup: {
      from: 'orders',
      let: { aid: '$_id' },
      pipeline: [
        { $match: { $expr: { $in: ['$$aid', '$items.accountId'] } } },
        { $unwind: '$items' },
        {
          $match: {
            $expr: { $eq: ['$items.accountId', '$$aid'] },
            status: 'completed',
          },
        },
      ],
      as: 'orderDocs',
    },
  });

  // Lịch sử xổ số (nguồn bán thứ 2)
  pipeline.push({
    $lookup: {
      from: 'spinhistories',
      let: { aid: '$_id' },
      pipeline: [{ $match: { $expr: { $eq: ['$accountId', '$$aid'] } } }],
      as: 'spinDocs',
    },
  });

  // Người mua + nguồn bán
  pipeline.push({
    $addFields: {
      orderInfo: { $arrayElemAt: ['$orderDocs', 0] },
      spinInfo: { $arrayElemAt: ['$spinDocs', 0] },
      buyerId: {
        $ifNull: ['$soldTo', { $arrayElemAt: ['$spinDocs.userId', 0] }],
      },
      source: {
        $cond: [
          { $gt: [{ $size: '$orderDocs' }, 0] },
          'order',
          {
            $cond: [
              { $gt: [{ $size: '$spinDocs' }, 0] },
              'spin',
              'unknown',
            ],
          },
        ],
      },
      soldDate: { $ifNull: ['$soldAt', '$createdAt'] },
    },
  });

  pipeline.push({
    $lookup: {
      from: 'users',
      localField: 'buyerId',
      foreignField: '_id',
      as: 'buyer',
    },
  });

  pipeline.push({
    $lookup: {
      from: 'categories',
      localField: 'categoryId',
      foreignField: '_id',
      as: 'category',
    },
  });

  pipeline.push({
    $lookup: {
      from: 'categories',
      localField: 'subcategoryId',
      foreignField: '_id',
      as: 'subcategory',
    },
  });

  // Lọc theo ngày bán (dùng soldDate = soldAt fallback createdAt)
  if (from || to) {
    const dateMatch = {};
    if (from) dateMatch.$gte = from;
    if (to) dateMatch.$lte = to;
    pipeline.push({ $match: { soldDate: dateMatch } });
  }

  // Lọc theo nguồn bán
  if (source && source !== 'all') {
    pipeline.push({ $match: { source } });
  }

  // Tìm kiếm: mã/tiêu đề/mô tả của acc + thông tin người mua + mã đơn hàng.
  // (username/password của acc được mã hóa nên không search được theo plaintext)
  if (search) {
    const rx = new RegExp(escapeRegex(search), 'i');
    pipeline.push({
      $match: {
        $or: [
          { code: rx },
          { title: rx },
          { description: rx },
          { 'orderInfo.orderNumber': rx },
          { 'buyer.username': rx },
          { 'buyer.fullName': rx },
          { 'buyer.email': rx },
          { 'buyer.phone': rx },
        ],
      },
    });
  }

  return pipeline;
};

// Danh sách tài khoản đã bán (có lọc, phân trang)
router.get('/sold-accounts', adminAuth, async (req, res) => {
  try {
    const {
      search = '',
      category = '',
      subcategory = '',
      from = '',
      to = '',
      minPrice = '',
      maxPrice = '',
      source = 'all',
      sort = 'soldAt_desc',
      page = 1,
      limit = 20,
    } = req.query;

    const currentPage = Math.max(1, parseInt(page) || 1);
    const pageSize = Math.min(100, Math.max(1, parseInt(limit) || 20));

    const sortSpec = {
      soldAt_desc: { soldDate: -1, _id: -1 },
      soldAt_asc: { soldDate: 1, _id: 1 },
      price_desc: { price: -1, soldDate: -1 },
      price_asc: { price: 1, soldDate: -1 },
    }[sort] || { soldDate: -1, _id: -1 };

    const pipeline = buildSoldAccountPipeline({
      search: search.trim(),
      category,
      subcategory,
      from: parseDateFilter(from, false),
      to: parseDateFilter(to, true),
      minPrice: minPrice !== '' && minPrice !== null && !isNaN(Number(minPrice))
        ? Number(minPrice)
        : null,
      maxPrice: maxPrice !== '' && maxPrice !== null && !isNaN(Number(maxPrice))
        ? Number(maxPrice)
        : null,
      source,
    });

    pipeline.push({
      $facet: {
        data: [
          { $sort: sortSpec },
          { $skip: (currentPage - 1) * pageSize },
          { $limit: pageSize },
        ],
        total: [{ $count: 'count' }],
      },
    });

    const [result] = await GameAccount.aggregate(pipeline);
    const rows = result?.data || [];
    const total = result?.total?.[0]?.count || 0;

    // Giải mã thông tin đăng nhập để admin xem được
    const accounts = rows.map((acc) => {
      const obj = { ...acc };
      obj.username = decrypt(acc.username || '');
      obj.password = decrypt(acc.password || '');
      obj.password2 = acc.password2 ? decrypt(acc.password2) : '';
      obj.category = acc.category?.[0] || null;
      obj.subcategory = acc.subcategory?.[0] || null;
      obj.buyer = acc.buyer?.[0] || null;
      obj.orderInfo = acc.orderInfo || null;
      obj.spinInfo = acc.spinInfo || null;
      // Giá thực tế trong đơn hàng (nếu có), fallback về giá niêm yết
      obj.soldPrice = acc.orderInfo?.items?.price ?? acc.price ?? 0;
      obj.orderNumber = acc.orderInfo?.orderNumber || null;
      obj.buyerSource = acc.source;
      delete obj.orderDocs;
      delete obj.spinDocs;
      return obj;
    });

    logAdminCredentialViews(req, req.user._id, accounts.map((a) => ({
      _id: a._id,
      orderId: a.orderInfo?._id || null,
    })));

    res.json({
      accounts,
      pagination: {
        page: currentPage,
        limit: pageSize,
        total,
        pages: Math.ceil(total / pageSize),
      },
    });
  } catch (error) {
    console.error('Get sold accounts error:', error);
    res.status(500).json({ message: 'Lỗi server', error: error.message });
  }
});

// Dữ liệu thống kê tài khoản đã bán (cho KPI + biểu đồ)
router.get('/sold-accounts/stats', adminAuth, async (req, res) => {
  try {
    const {
      search = '',
      category = '',
      subcategory = '',
      from = '',
      to = '',
      minPrice = '',
      maxPrice = '',
      source = 'all',
    } = req.query;

    const pipeline = buildSoldAccountPipeline({
      search: search.trim(),
      category,
      subcategory,
      from: parseDateFilter(from, false),
      to: parseDateFilter(to, true),
      minPrice: minPrice !== '' && minPrice !== null && !isNaN(Number(minPrice))
        ? Number(minPrice)
        : null,
      maxPrice: maxPrice !== '' && maxPrice !== null && !isNaN(Number(maxPrice))
        ? Number(maxPrice)
        : null,
      source,
    });

    const thirtyDaysAgo = new Date();
    thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);

    pipeline.push({
      $facet: {
        summary: [
          {
            $group: {
              _id: null,
              totalAccounts: { $sum: 1 },
              totalRevenue: { $sum: '$price' },
              buyers: { $addToSet: '$buyerId' },
            },
          },
        ],
        recent: [
          { $match: { soldDate: { $gte: thirtyDaysAgo } } },
          { $count: 'count' },
        ],
        soldByDay: [
          {
            $group: {
              _id: { $dateToString: { format: '%Y-%m-%d', date: '$soldDate' } },
              count: { $sum: 1 },
              revenue: { $sum: '$price' },
            },
          },
          { $sort: { _id: 1 } },
        ],
        byCategory: [
          { $unwind: '$category' },
          {
            $group: {
              _id: '$category.name',
              count: { $sum: 1 },
              revenue: { $sum: '$price' },
            },
          },
          { $sort: { revenue: -1 } },
          { $limit: 8 },
        ],
        bySource: [
          { $group: { _id: '$source', count: { $sum: 1 } } },
        ],
        topBuyers: [
          { $unwind: '$buyer' },
          {
            $group: {
              _id: '$buyer.username',
              fullName: { $first: '$buyer.fullName' },
              count: { $sum: 1 },
              totalSpent: { $sum: '$price' },
            },
          },
          { $sort: { totalSpent: -1 } },
          { $limit: 10 },
        ],
      },
    });

    const [result] = await GameAccount.aggregate(pipeline);
    const summary = result?.summary?.[0] || {};

    res.json({
      summary: {
        totalAccounts: summary.totalAccounts || 0,
        totalRevenue: summary.totalRevenue || 0,
        totalBuyers: (summary.buyers || []).filter(Boolean).length,
        recentAccounts: result?.recent?.[0]?.count || 0,
      },
      soldByDay: (result?.soldByDay || []).map((d) => ({
        date: d._id,
        count: d.count,
        revenue: d.revenue,
      })),
      byCategory: (result?.byCategory || []).map((c) => ({
        name: c._id,
        count: c.count,
        revenue: c.revenue,
      })),
      bySource: (result?.bySource || []).map((s) => ({
        source: s._id,
        count: s.count,
      })),
      topBuyers: (result?.topBuyers || []).map((b) => ({
        username: b._id,
        fullName: b.fullName,
        count: b.count,
        totalSpent: b.totalSpent,
      })),
    });
  } catch (error) {
    console.error('Get sold accounts stats error:', error);
    res.status(500).json({ message: 'Lỗi server', error: error.message });
  }
});

// ==================== ORDERS ====================

// Get all orders (admin)
router.get('/orders', adminAuth, async (req, res) => {
  try {
    const { status, page = 1, limit = 20 } = req.query;
    const query = {};

    if (status) query.status = status;

    const skip = (parseInt(page) - 1) * parseInt(limit);

    const orders = await Order.find(query)
      .populate('userId', 'fullName username email phone')
      .populate({
        path: 'items.accountId',
        populate: { path: 'categoryId', select: 'name' }
      })
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(parseInt(limit));

    // Decrypt credentials cho admin xem
    orders.forEach(order => {
      if (order.items && order.items.length) {
        order.items.forEach(item => {
          if (item.accountId && typeof item.accountId === 'object' && item.accountId.username) {
            try {
              item.accountId.username = item.accountId.username ? decrypt(item.accountId.username) : '';
              item.accountId.password = item.accountId.password ? decrypt(item.accountId.password) : '';
              item.accountId.password2 = item.accountId.password2 ? decrypt(item.accountId.password2) : '';
            } catch (e) {
              // keep encrypted if decrypt fails
            }
          }
        });
      }
    });

    logAdminCredentialViews(req, req.user._id, orders.flatMap((o) =>
      (o.items || []).filter((i) => i.accountId).map((i) => ({ accountId: i.accountId._id, orderId: o._id }))
    ));

    const total = await Order.countDocuments(query);

    res.json({
      orders,
      pagination: {
        page: parseInt(page),
        limit: parseInt(limit),
        total,
        pages: Math.ceil(total / parseInt(limit))
      }
    });
  } catch (error) {
    res.status(500).json({ message: 'Lỗi server', error: error.message });
  }
});

// Update order status (admin)
router.put('/orders/:id/status', adminAuth, async (req, res) => {
  try {
    const { status } = req.body;
    if (!['pending', 'completed', 'cancelled'].includes(status)) {
      return res.status(400).json({ message: 'Trạng thái không hợp lệ' });
    }

    const order = await Order.findById(req.params.id);
    if (!order) {
      return res.status(404).json({ message: 'Đơn hàng không tồn tại' });
    }

    const prevStatus = order.status;

    // Đồng bộ trạng thái tài khoản theo trạng thái đơn:
    //   - Hủy đơn            → trả account về 'available' (giải phóng).
    //   - Hoàn thành lại đơn  → đặt account về 'sold' cho người mua.
    // Điều này giữ cho số liệu "số tài khoản đã bán" khớp với thực tế tài
    // khoản nào đang ở trạng thái 'sold'.
    if (status === 'cancelled' && prevStatus !== 'cancelled') {
      for (const item of order.items) {
        await GameAccount.findByIdAndUpdate(item.accountId, {
          status: 'available',
          soldTo: null,
          soldAt: null
        });
      }
    } else if (status === 'completed' && prevStatus === 'cancelled') {
      for (const item of order.items) {
        await GameAccount.findByIdAndUpdate(item.accountId, {
          status: 'sold',
          soldTo: order.userId,
          soldAt: new Date()
        });
      }
    }

    order.status = status;
    await order.save();

    // === Thống kê: cập nhật số liệu theo thay đổi trạng thái ===
    // - Chuyển sang 'completed' lần đầu → ghi thêm đơn / doanh thu / tài khoản bán.
    // - Chuyển từ 'completed' sang trạng thái khác → hoàn tác số liệu đã ghi.
    //
    // Gọi SAU khi đã cập nhật trạng thái tài khoản + lưu đơn, để khi hoàn tác
    // thì số liệu khớp với trạng thái thực tế của tài khoản.
    if (status === 'completed' && prevStatus !== 'completed') {
      recordOrderCompleted(order).catch((err) =>
        console.error('dailyStats recordOrderCompleted error:', err.message)
      );
    } else if (prevStatus === 'completed' && status !== 'completed') {
      revertOrderStats(order).catch((err) =>
        console.error('dailyStats revertOrderStats error:', err.message)
      );
    }

    res.json({ message: 'Cập nhật trạng thái thành công', order });
  } catch (error) {
    res.status(500).json({ message: 'Lỗi server', error: error.message });
  }
});

// ==================== DEPOSITS ====================

// Get pending deposits count by method
router.get('/deposits/pending-count', adminAuth, async (req, res) => {
  try {
    const [bankCount, cardCount] = await Promise.all([
      DepositRequest.countDocuments({
        depositMethod: { $in: ['bank', null] },
        status: 'pending'
      }),
      DepositRequest.countDocuments({
        depositMethod: 'card',
        status: 'pending'
      })
    ]);

    res.json({ 
      bank: bankCount, 
      card: cardCount,
      total: bankCount + cardCount
    });
  } catch (error) {
    console.error('Get pending count error:', error);
    res.status(500).json({ message: 'Lỗi server', error: error.message });
  }
});

// Get all deposit requests
router.get('/deposits', adminAuth, async (req, res) => {
  try {
    const { status, search, depositMethod, ip, page = 1, limit = 100 } = req.query;
    const query = {};
    
    if (status) query.status = status;
    
    // Filter by deposit method
    if (depositMethod) {
      if (depositMethod === 'bank') {
        query.depositMethod = { $in: ['bank', null] };
      } else {
        query.depositMethod = depositMethod;
      }
    }

    // Lọc chính xác theo IP — admin soi lệnh nạp của một địa chỉ cụ thể.
    if (ip) {
      query.ipAddress = String(ip).trim();
    }
    
    // Search functionality
    if (search) {
      const users = await User.find({
        $or: [
          { username: new RegExp(search, 'i') },
          { email: new RegExp(search, 'i') },
          { fullName: new RegExp(search, 'i') }
        ]
      }).select('_id');
      
      query.$or = [
        { userId: { $in: users.map(u => u._id) } },
        { transferNote: new RegExp(search, 'i') },
        { cardSerial: new RegExp(search, 'i') },
        { transactionCode: new RegExp(search, 'i') },
        // IP: escape để dấu "." không bị hiểu là wildcard (tìm đúng dạng IP).
        { ipAddress: new RegExp(escapeRegex(search), 'i') }
      ];
    }

    const skip = (parseInt(page) - 1) * parseInt(limit);

    const deposits = await DepositRequest.find(query)
      .populate('userId', 'fullName username email phone')
      .populate('bankAccountId', 'bankName accountNumber accountName identifier')
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(parseInt(limit));

    const total = await DepositRequest.countDocuments(query);

    res.json({
      deposits,
      pagination: {
        page: parseInt(page),
        limit: parseInt(limit),
        total,
        pages: Math.ceil(total / parseInt(limit))
      }
    });
  } catch (error) {
    console.error('Get deposits error:', error);
    res.status(500).json({ message: 'Lỗi server', error: error.message });
  }
});

// Approve deposit
router.put('/deposits/:id/approve', adminAuth, async (req, res) => {
  const session = await mongoose.startSession();
  session.startTransaction();
  try {
    const deposit = await DepositRequest.findById(req.params.id).session(session);

    if (!deposit) {
      await session.abortTransaction();
      session.endSession();
      return res.status(404).json({ message: 'Yêu cầu không tồn tại' });
    }

    if (deposit.status !== 'pending') {
      await session.abortTransaction();
      session.endSession();
      return res.status(400).json({ message: 'Yêu cầu đã được xử lý' });
    }

    // Lấy user trước khi update deposit
    const user = await User.findById(deposit.userId).session(session);
    if (!user) {
      await session.abortTransaction();
      session.endSession();
      return res.status(404).json({ message: 'Không tìm thấy người dùng liên quan đến yêu cầu nạp tiền này' });
    }

    // Update deposit
    deposit.status = 'approved';
    deposit.processedAt = new Date();
    deposit.processedBy = req.user._id;
    await deposit.save({ session });

    // Update user balance — dùng `receivedAmount` (số tiền thực nhận) thay vì `amount`
    // Fallback về `amount` cho dữ liệu cũ (chưa có receivedAmount).
    const credited = (typeof deposit.receivedAmount === 'number' && deposit.receivedAmount !== null)
      ? deposit.receivedAmount
      : deposit.amount;
    user.balance += credited;

    // `totalDeposited` và spins tính theo mệnh giá thẻ user bỏ ra (faceAmount) — không phải
    // số tiền user nhận. Fallback về `amount` cho data cũ / ATM (faceAmount === amount).
    const depositedBase = (typeof deposit.faceAmount === 'number' && deposit.faceAmount !== null)
      ? deposit.faceAmount
      : deposit.amount;
    const prevTotalDeposited = user.totalDeposited || 0;
    const newTotalDeposited = prevTotalDeposited + depositedBase;
    const spinsAwarded = calculateSpinsAwarded(prevTotalDeposited, newTotalDeposited);
    user.totalDeposited = newTotalDeposited;
    user.spins = (user.spins || 0) + spinsAwarded;

    await user.save({ session });

    // Commit transaction — cả 2 thay đổi đều được apply hoặc không có gì được apply
    await session.commitTransaction();
    session.endSession();

    // === Thống kê: ghi nhận 1 lượt nạp + tổng tiền nạp ===
    // Cờ `statsRecorded` đảm bảo chỉ tính 1 lần dù có nhiều đường duyệt.
    recordDepositApproved(deposit).catch((err) =>
      console.error('dailyStats recordDepositApproved error:', err.message)
    );

    res.json({
      message: 'Đã duyệt yêu cầu nạp tiền',
      deposit,
      userBalance: user.balance,
      spinsAwarded
    });
  } catch (error) {
    await session.abortTransaction();
    session.endSession();
    console.error('Approve deposit error:', error);
    res.status(500).json({ message: 'Lỗi server khi duyệt nạp tiền', error: error.message });
  }
});

// Reject deposit
router.put('/deposits/:id/reject', adminAuth, async (req, res) => {
  try {
    const { adminNote } = req.body;
    
    const deposit = await DepositRequest.findById(req.params.id);
    
    if (!deposit) {
      return res.status(404).json({ message: 'Yêu cầu không tồn tại' });
    }

    if (deposit.status !== 'pending') {
      return res.status(400).json({ message: 'Yêu cầu đã được xử lý' });
    }

    deposit.status = 'rejected';
    deposit.adminNote = adminNote || 'Không hợp lệ';
    deposit.processedAt = new Date();
    deposit.processedBy = req.user._id;
    await deposit.save();

    res.json({ 
      message: 'Đã từ chối yêu cầu nạp tiền',
      deposit 
    });
  } catch (error) {
    res.status(500).json({ message: 'Lỗi server', error: error.message });
  }
});

// ==================== BANK ACCOUNTS ====================

// Get all bank accounts
router.get('/bank-accounts', adminAuth, async (req, res) => {
  try {
    const bankAccounts = await BankAccount.find().sort({ order: 1 });
    res.json(bankAccounts);
  } catch (error) {
    res.status(500).json({ message: 'Lỗi server', error: error.message });
  }
});

// Create bank account
router.post('/bank-accounts', adminAuth, async (req, res) => {
  try {
    const { bankName, accountNumber, qrCodeImage, isActive, order, useVietQr, vietqrTemplate } = req.body;
    const payload = {
      bankName,
      accountNumber,
      accountName: req.body.accountName,
      qrCodeImage: qrCodeImage || '',
      isActive: isActive !== undefined ? isActive : true,
      order: order || 0,
      useVietQr: useVietQr !== undefined ? !!useVietQr : false,
      vietqrTemplate: vietqrTemplate || 'compact2',
      // identifier: định danh duy nhất = bankName + accountNumber (không có khoảng trắng)
      identifier: `${bankName?.toLowerCase().replace(/\s+/g, '')}_${accountNumber}`,
    };
    const bankAccount = new BankAccount(payload);
    await bankAccount.save();
    res.status(201).json(bankAccount);
  } catch (error) {
    if (error.code === 11000) {
      return res.status(400).json({ message: 'Tài khoản ngân hàng này đã tồn tại' });
    }
    res.status(500).json({ message: 'Lỗi server', error: error.message });
  }
});

// Update bank account
router.put('/bank-accounts/:id', adminAuth, async (req, res) => {
  try {
    const bankAccount = await BankAccount.findById(req.params.id);
    if (!bankAccount) {
      return res.status(404).json({ message: 'Không tìm thấy tài khoản ngân hàng' });
    }
    // Cập nhật từng trường, giữ nguyên identifier
    const { bankName, accountNumber, accountName, qrCodeImage, isActive, order, useVietQr, vietqrTemplate } = req.body;
    if (bankName !== undefined) bankAccount.bankName = bankName;
    if (accountNumber !== undefined) bankAccount.accountNumber = accountNumber;
    if (accountName !== undefined) bankAccount.accountName = accountName;
    if (qrCodeImage !== undefined) bankAccount.qrCodeImage = qrCodeImage;
    if (isActive !== undefined) bankAccount.isActive = isActive;
    if (order !== undefined) bankAccount.order = order;
    if (useVietQr !== undefined) bankAccount.useVietQr = useVietQr;
    if (vietqrTemplate !== undefined) bankAccount.vietqrTemplate = vietqrTemplate;
    await bankAccount.save();
    res.json(bankAccount);
  } catch (error) {
    if (error.code === 11000) {
      return res.status(400).json({ message: 'Tài khoản ngân hàng này đã tồn tại' });
    }
    res.status(500).json({ message: 'Lỗi server', error: error.message });
  }
});

// Delete bank account
router.delete('/bank-accounts/:id', adminAuth, async (req, res) => {
  try {
    await BankAccount.findByIdAndDelete(req.params.id);
    res.json({ message: 'Đã xóa tài khoản ngân hàng' });
  } catch (error) {
    res.status(500).json({ message: 'Lỗi server', error: error.message });
  }
});

// Toggle bank account
router.put('/bank-accounts/:id/toggle', adminAuth, async (req, res) => {
  try {
    const bankAccount = await BankAccount.findById(req.params.id);
    bankAccount.isActive = !bankAccount.isActive;
    await bankAccount.save();
    res.json(bankAccount);
  } catch (error) {
    res.status(500).json({ message: 'Lỗi server', error: error.message });
  }
});

// ==================== USERS ====================

// Get all users - include hashed password
router.get('/users', adminAuth, async (req, res) => {
  try {
    const { page = 1, limit = 20, search, status, role, hasPurchases } = req.query;
    const skip = (parseInt(page) - 1) * parseInt(limit);

    // Build query object
    const query = {};

    // Filter by status (active/inactive)
    if (status && status !== 'all') {
      query.isActive = status === 'active';
    }

    // Filter by role (user/admin)
    if (role && role !== 'all') {
      query.role = role;
    } else {
      // Default: show only users unless explicitly filtered
      query.role = 'user';
    }

    // Apply search if exists
    if (search) {
      query.$or = [
        { username: { $regex: search, $options: 'i' } },
        { fullName: { $regex: search, $options: 'i' } },
        { phone: { $regex: search, $options: 'i' } }
      ];
    }

    const users = await User.find(query)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(parseInt(limit))
      .lean();

    // Get purchased accounts count for each user
    let usersWithStats = await Promise.all(
      users.map(async (user) => {
        const purchasedAccountsCount = await Order.countDocuments({
          userId: user._id,
          status: 'completed'
        });
        return {
          ...user,
          purchasedAccountsCount
        };
      })
    );

    // Apply hasPurchases filter (must be done after counting)
    if (hasPurchases && hasPurchases !== 'all') {
      if (hasPurchases === 'yes') {
        usersWithStats = usersWithStats.filter(u => u.purchasedAccountsCount > 0);
      } else if (hasPurchases === 'no') {
        usersWithStats = usersWithStats.filter(u => u.purchasedAccountsCount === 0);
      }
    }

    const total = await User.countDocuments(query);
    const pageNum = parseInt(page);
    const limitNum = parseInt(limit);
    const totalPages = Math.ceil(total / limitNum);

    res.json({
      users: usersWithStats,
      pagination: {
        currentPage: pageNum,
        totalPages,
        totalUsers: total,
        limit: limitNum,
        hasNextPage: pageNum < totalPages,
        hasPrevPage: pageNum > 1
      }
    });
  } catch (error) {
    res.status(500).json({ message: 'Lỗi server', error: error.message });
  }
});

// Toggle user status
router.put('/users/:id/toggle-status', adminAuth, async (req, res) => {
  try {
    const user = await User.findById(req.params.id);
    user.isActive = !user.isActive;
    await user.save();
    res.json({ message: 'Đã cập nhật trạng thái', user });
  } catch (error) {
    res.status(500).json({ message: 'Lỗi server', error: error.message });
  }
});

// Adjust user balance
router.put('/users/:id/adjust-balance', adminAuth, async (req, res) => {
  try {
    const { amount, action } = req.body; // action: 'add', 'subtract', or 'set'
    
    const user = await User.findById(req.params.id);
    
    if (action === 'add') {
      // Calculate spins before adding balance
      const prevTotalDeposited = user.totalDeposited || 0;
      const newTotalDeposited = prevTotalDeposited + amount;
      const spinsAwarded = calculateSpinsAwarded(prevTotalDeposited, newTotalDeposited);
      
      user.balance += amount;
      user.totalDeposited = newTotalDeposited;
      user.spins = (user.spins || 0) + spinsAwarded;
      
      console.log(`✅ Adjust balance for ${user.username}: +${amount}đ, totalDeposited: ${user.totalDeposited}, spins awarded: ${spinsAwarded}, total spins: ${user.spins}`);
    } else if (action === 'subtract') {
      user.balance = Math.max(0, user.balance - amount);
      console.log(`✅ Adjust balance for ${user.username}: -${amount}đ, new balance: ${user.balance}`);
    } else if (action === 'set') {
      // Set balance directly to the specified amount
      const oldBalance = user.balance;
      user.balance = Math.max(0, parseInt(amount));
      console.log(`✅ Set balance for ${user.username}: ${oldBalance}đ → ${user.balance}đ`);
    }
    
    await user.save();
    res.json({ message: 'Đã điều chỉnh số dư', user });
  } catch (error) {
    res.status(500).json({ message: 'Lỗi server', error: error.message });
  }
});

// Change user password (admin)
router.patch('/users/:id/password', adminAuth, async (req, res) => {
  try {
    const { newPassword } = req.body;

    if (!newPassword || newPassword.length < 6) {
      return res.status(400).json({ 
        message: 'Mật khẩu phải có ít nhất 6 ký tự' 
      });
    }

    const user = await User.findById(req.params.id);

    if (!user) {
      return res.status(404).json({ message: 'Người dùng không tồn tại' });
    }

    // Set new password (will be hashed by pre-save hook)
    user.password = newPassword;
    await user.save();

    console.log(`✅ Admin ${req.user.username} changed password for user ${user.username}`);

    // Return user with hashed password for admin verification
    const userObj = user.toObject();
    
    res.json({ 
      message: 'Đã đổi mật khẩu thành công',
      user: {
        _id: userObj._id,
        username: userObj.username,
        password: userObj.password // hashed password
      }
    });
  } catch (error) {
    console.error('Change password error:', error);
    res.status(500).json({ message: 'Lỗi server', error: error.message });
  }
});

// Delete user and related data
router.delete('/users/:id', adminAuth, async (req, res) => {
  try {
    const userId = req.params.id;

    // Validate ObjectId
    if (!mongoose.Types.ObjectId.isValid(userId)) {
      return res.status(400).json({ message: 'ID người dùng không hợp lệ' });
    }

    const user = await User.findById(userId);
    if (!user) {
      return res.status(404).json({ message: 'Người dùng không tồn tại' });
    }

    // Prevent deleting admin user
    if (user.role === 'admin') {
      return res.status(403).json({ message: 'Không thể xóa tài khoản admin' });
    }

    // Delete related data
    await Promise.all([
      Order.deleteMany({ userId }),
      DepositRequest.deleteMany({ userId }),
      SpinHistory.deleteMany({ userId })
    ]);

    // Delete user
    await User.findByIdAndDelete(userId);

    console.log(`✅ Admin ${req.user.username} deleted user ${user.username} (ID: ${userId})`);

    res.json({ 
      message: 'Đã xóa người dùng và dữ liệu liên quan thành công'
    });
  } catch (error) {
    console.error('Delete user error:', error);
    res.status(500).json({ message: 'Lỗi server', error: error.message });
  }
});

// Get user's purchased accounts
router.get('/users/:id/purchased-accounts', adminAuth, async (req, res) => {
  try {
    const userId = req.params.id;

    // Validate ObjectId
    if (!mongoose.Types.ObjectId.isValid(userId)) {
      return res.status(400).json({ message: 'ID người dùng không hợp lệ' });
    }

    const user = await User.findById(userId);
    if (!user) {
      return res.status(404).json({ message: 'Người dùng không tồn tại' });
    }

    // Get all completed orders with account details
    // Order lưu sản phẩm ở items[].accountId (không phải field accountId ở top level)
    const orders = await Order.find({
      userId,
      status: 'completed'
    })
      .populate({
        path: 'items.accountId',
        populate: { path: 'categoryId', select: 'name' }
      })
      .sort({ createdAt: -1 })
      .lean();

    console.log(`✅ Admin ${req.user.username} viewed purchased accounts for user ${user.username}`);

    // Mỗi đơn hàng có thể chứa nhiều tài khoản -> tách ra từng acc
    const accounts = [];
    orders.forEach((order) => {
      (order.items || []).forEach((item) => {
        const acc = item.accountId;
        if (!acc) return;
        accounts.push({
          _id: acc._id,
          orderId: order._id,
          orderNumber: order.orderNumber,
          code: acc.code,
          title: acc.title,
          category: acc.categoryId?.name || 'N/A',
          username: acc.username ? decrypt(acc.username) : 'N/A',
          password: acc.password ? decrypt(acc.password) : 'N/A',
          price: item.price ?? acc.price ?? 0,
          purchasedAt: order.createdAt,
          deliveryStatus: order.status
        });
      });
    });

    res.json({
      username: user.username,
      fullName: user.fullName,
      totalPurchased: accounts.length,
      accounts
    });
  } catch (error) {
    console.error('Get purchased accounts error:', error);
    res.status(500).json({ message: 'Lỗi server', error: error.message });
  }
});

// Adjust user spins
router.put('/users/:id/spins', adminAuth, async (req, res) => {
  try {
    const { spins } = req.body;
    
    if (typeof spins !== 'number' || spins < 0) {
      return res.status(400).json({ message: 'Số lượt quay phải là số nguyên không âm' });
    }

    const user = await User.findById(req.params.id);
    if (!user) {
      return res.status(404).json({ message: 'Người dùng không tồn tại' });
    }

    const oldSpins = user.spins || 0;
    user.spins = spins;
    await user.save();

    console.log(`✅ Admin ${req.user.username} adjusted spins for ${user.username}: ${oldSpins} → ${spins}`);

    res.json({ 
      message: 'Đã cập nhật số lượt quay thành công',
      user 
    });
  } catch (error) {
    console.error('Adjust spins error:', error);
    res.status(500).json({ message: 'Lỗi server', error: error.message });
  }
});

// Cấu hình danh sách IP được phép cho tài khoản admin.
// Danh sách rỗng = không giới hạn IP.
router.patch('/users/:id/allowed-ips', adminAuth, async (req, res) => {
  try {
    const { allowedIps } = req.body;

    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ message: 'ID người dùng không hợp lệ' });
    }

    const user = await User.findById(req.params.id);
    if (!user) {
      return res.status(404).json({ message: 'Người dùng không tồn tại' });
    }

    if (user.role !== 'admin') {
      return res.status(400).json({ message: 'Chỉ có thể cấu hình IP cho tài khoản admin' });
    }

    const { ips, invalid } = parseAllowedIps(allowedIps);
    if (invalid.length > 0) {
      return res.status(400).json({
        message: `IP không hợp lệ: ${invalid.slice(0, 5).join(', ')}${invalid.length > 5 ? '...' : ''}`,
      });
    }

    if (ips.length > MAX_ALLOWED_IPS) {
      return res.status(400).json({
        message: `Tối đa ${MAX_ALLOWED_IPS} IP cho mỗi tài khoản admin`,
      });
    }

    const currentIp = getClientIp(req);

    // Không cho admin tự khóa mình ra khỏi hệ thống khi đang có giới hạn IP.
    const isSelf = user._id.toString() === req.user._id.toString();
    if (isSelf && ips.length > 0 && !checkAdminIpAccess({ allowedIps: ips }, currentIp).allowed) {
      return res.status(400).json({
        message: `IP hiện tại (${currentIp}) phải nằm trong danh sách khi bạn tự cấu hình.`,
      });
    }

    user.allowedIps = ips;
    await user.save();

    console.log(`✅ Admin ${req.user.username} updated allowed IPs for ${user.username}: ${ips.join(', ') || '(unrestricted)'}`);

    res.json({
      message: ips.length > 0
        ? `Đã cập nhật ${ips.length} IP được phép`
        : 'Đã bỏ giới hạn IP cho tài khoản này',
      currentIp,
      user: {
        _id: user._id,
        username: user.username,
        allowedIps: user.allowedIps,
        lastLogin: user.lastLogin,
        lastLoginIp: user.lastLoginIp,
      },
    });
  } catch (error) {
    console.error('Update allowed IPs error:', error);
    res.status(500).json({ message: 'Lỗi server', error: error.message });
  }
});

// ==================== SLIDERS ====================

// Get all sliders
router.get('/sliders', adminAuth, async (req, res) => {
  try {
    const sliders = await Slider.find().sort({ order: 1 });
    res.json(sliders);
  } catch (error) {
    res.status(500).json({ message: 'Lỗi server', error: error.message });
  }
});

// Create slider
router.post('/sliders', adminAuth, async (req, res) => {
  try {
    const slider = new Slider(req.body);
    await slider.save();
    res.status(201).json(slider);
  } catch (error) {
    res.status(500).json({ message: 'Lỗi server', error: error.message });
  }
});

// Update slider
router.put('/sliders/:id', adminAuth, async (req, res) => {
  try {
    const slider = await Slider.findByIdAndUpdate(
      req.params.id,
      req.body,
      { returnDocument: 'after' }
    );
    res.json(slider);
  } catch (error) {
    res.status(500).json({ message: 'Lỗi server', error: error.message });
  }
});

// Delete slider
router.delete('/sliders/:id', adminAuth, async (req, res) => {
  try {
    await Slider.findByIdAndDelete(req.params.id);
    res.json({ message: 'Đã xóa slider' });
  } catch (error) {
    res.status(500).json({ message: 'Lỗi server', error: error.message });
  }
});

// ==================== NOTIFICATIONS ====================

// Get all notifications
router.get('/notifications', adminAuth, async (req, res) => {
  try {
    const notifications = await Notification.find().sort({ order: 1 });
    res.json(notifications);
  } catch (error) {
    res.status(500).json({ message: 'Lỗi server', error: error.message });
  }
});

// Get single notification
router.get('/notifications/:id', adminAuth, async (req, res) => {
  try {
    const notification = await Notification.findById(req.params.id);
    if (!notification) {
      return res.status(404).json({ message: 'Không tìm thấy thông báo' });
    }
    res.json(notification);
  } catch (error) {
    res.status(500).json({ message: 'Lỗi server', error: error.message });
  }
});

// Create notification
router.post('/notifications', adminAuth, async (req, res) => {
  try {
    const notification = new Notification(req.body);
    await notification.save();
    res.status(201).json(notification);
  } catch (error) {
    res.status(500).json({ message: 'Lỗi server', error: error.message });
  }
});

// Update notification
router.put('/notifications/:id', adminAuth, async (req, res) => {
  try {
    const notification = await Notification.findByIdAndUpdate(
      req.params.id,
      req.body,
      { returnDocument: 'after' }
    );
    res.json(notification);
  } catch (error) {
    res.status(500).json({ message: 'Lỗi server', error: error.message });
  }
});

// Delete notification
router.delete('/notifications/:id', adminAuth, async (req, res) => {
  try {
    await Notification.findByIdAndDelete(req.params.id);
    res.json({ message: 'Đã xóa thông báo' });
  } catch (error) {
    res.status(500).json({ message: 'Lỗi server', error: error.message });
  }
});

// ==================== SITE SETTINGS ====================

// Get all settings
router.get('/settings', adminAuth, async (req, res) => {
  try {
    const settings = await SiteSetting.find();
    res.json(settings);
  } catch (error) {
    res.status(500).json({ message: 'Lỗi server', error: error.message });
  }
});

// Get logo settings
router.get('/settings/logo', adminAuth, async (req, res) => {
  try {
    const logoHeader = await SiteSetting.findOne({ key: 'logo_header' });
    const logoFooter = await SiteSetting.findOne({ key: 'logo_footer' });
    
    res.json({
      logoHeader: logoHeader?.value || null,
      logoFooter: logoFooter?.value || null
    });
  } catch (error) {
    res.status(500).json({ message: 'Lỗi server', error: error.message });
  }
});

// Update logo
router.put('/settings/logo', adminAuth, async (req, res) => {
  try {
    const { logoHeader, logoFooter } = req.body;

    if (logoHeader !== undefined) {
      await SiteSetting.findOneAndUpdate(
        { key: 'logo_header' },
        { 
          key: 'logo_header',
          value: logoHeader,
          type: 'image',
          description: 'Logo hiển thị trên header'
        },
        { upsert: true, returnDocument: 'after' }
      );
    }

    if (logoFooter !== undefined) {
      await SiteSetting.findOneAndUpdate(
        { key: 'logo_footer' },
        { 
          key: 'logo_footer',
          value: logoFooter,
          type: 'image',
          description: 'Logo hiển thị trên footer'
        },
        { upsert: true, returnDocument: 'after' }
      );
    }

    res.json({ message: 'Đã cập nhật logo' });
  } catch (error) {
    res.status(500).json({ message: 'Lỗi server', error: error.message });
  }
});

// Update single logo
router.put('/logo', adminAuth, async (req, res) => {
  try {
    const { logo } = req.body;

    if (!logo) {
      return res.status(400).json({ message: 'Logo URL is required' });
    }

    await SiteSetting.findOneAndUpdate(
      { key: 'logo' },
      { key: 'logo', value: logo, type: 'image' },
      { upsert: true, returnDocument: 'after' }
    );

    res.json({ message: 'Đã cập nhật logo', logo });
  } catch (error) {
    res.status(500).json({ message: 'Lỗi server', error: error.message });
  }
});

// Bulk upsert settings (PUT /api/admin/settings) — accepts an object of { key: value }
router.put('/settings', adminAuth, async (req, res) => {
  try {
    const body = req.body || {};
    const entries = Object.entries(body).filter(([, v]) => v !== undefined && v !== null);

    if (entries.length === 0) {
      return res.json({ message: 'Không có dữ liệu để cập nhật', settings: [] });
    }

    const results = [];
    for (const [key, value] of entries) {
      const setting = await SiteSetting.findOneAndUpdate(
        { key },
        {
          key,
          value: typeof value === 'object' ? value : String(value),
          type: typeof value === 'object' ? 'object' : 'text',
          updatedAt: new Date(),
        },
        { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }
      );
      results.push(setting);
    }

    res.json({ message: 'Đã cập nhật cài đặt', settings: results });
  } catch (error) {
    console.error('Bulk update settings error:', error);
    res.status(500).json({ message: 'Lỗi server', error: error.message });
  }
});

// Update or create setting
router.put('/settings/:key', adminAuth, async (req, res) => {
  try {
    const { value, type, description } = req.body;
    
    const setting = await SiteSetting.findOneAndUpdate(
      { key: req.params.key },
      { 
        key: req.params.key,
        value,
        type: type || 'text',
        description: description || ''
      },
      { upsert: true, returnDocument: 'after' }
    );

    res.json(setting);
  } catch (error) {
    res.status(500).json({ message: 'Lỗi server', error: error.message });
  }
});

// ==================== FRONTEND CACHE ====================

// Bump frontend cache version → mọi client đang mở sẽ xóa store zustand
// đã persist (kể cả auth) và reload lấy dữ liệu/link mới.
router.post('/frontend-cache/refresh', adminAuth, async (req, res) => {
  try {
    const version = new Date().toISOString();
    const bumpedBy = req.user?.username || req.user?.email || req.user?._id?.toString() || 'admin';

    const doc = await FrontendCache.findOneAndUpdate(
      { key: 'frontend' },
      {
        key: 'frontend',
        version,
        bumpedAt: new Date(),
        bumpedBy,
      },
      { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }
    );

    console.log(`[frontend-cache] version bumped to ${version} by ${bumpedBy}`);

    res.json({
      message: 'Đã refresh cache frontend cho toàn bộ người dùng',
      version: doc.version,
      bumpedAt: doc.bumpedAt,
    });
  } catch (error) {
    console.error('Frontend cache refresh error:', error);
    res.status(500).json({ message: 'Lỗi server', error: error.message });
  }
});

// Trạng thái cache hiện tại (để admin UI hiển thị)
router.get('/frontend-cache/status', adminAuth, async (req, res) => {
  try {
    const doc = await FrontendCache.findOne({ key: 'frontend' });

    res.set('Cache-Control', 'no-store');
    res.json({
      version: doc?.version || '',
      bumpedAt: doc?.bumpedAt || null,
      bumpedBy: doc?.bumpedBy || '',
    });
  } catch (error) {
    res.status(500).json({ message: 'Lỗi server', error: error.message });
  }
});

// ==================== SPIN REWARDS ====================

// Get all spin rewards
router.get('/spin/rewards', adminAuth, async (req, res) => {
  try {
    const rewards = await SpinReward.find({})
      .populate('accountId', 'title images price')
      .sort({ createdAt: -1 });

    res.json(rewards);
  } catch (error) {
    console.error('Get spin rewards error:', error);
    res.status(500).json({ message: 'Lỗi server', error: error.message });
  }
});

// Create spin reward
router.post('/spin/rewards', adminAuth, async (req, res) => {
  try {
    const {
      label,
      rewardType,
      value,
      accountId,
      voucherCode,
      voucherDiscount,
      probability,
      color,
      icon,
      isActive,
      stock
    } = req.body;

    if (!rewardType || !['cash', 'account', 'voucher', 'nothing'].includes(rewardType)) {
      return res.status(400).json({ message: 'RewardType không hợp lệ' });
    }

    // Check total probability across all active rewards
    const existingRewards = await SpinReward.find({ isActive: true });
    const totalProb = existingRewards.reduce((sum, r) => sum + r.probability, 0);

    if (totalProb + probability > 100) {
      return res.status(400).json({
        message: `Tổng xác suất vượt quá 100%. Hiện tại: ${totalProb}%, thêm ${probability}% sẽ = ${totalProb + probability}%`
      });
    }

    const reward = new SpinReward({
      label,
      rewardType,
      value: value || 0,
      accountId: accountId || null,
      voucherCode: voucherCode || '',
      voucherDiscount: voucherDiscount || 0,
      probability,
      color: color || '#FF6D00',
      icon: icon || '',
      isActive: isActive !== undefined ? isActive : true,
      stock: stock || null
    });

    await reward.save();
    await reward.populate('accountId', 'title images price');

    res.status(201).json(reward);
  } catch (error) {
    console.error('Create spin reward error:', error);
    res.status(500).json({ message: 'Lỗi server', error: error.message });
  }
});

// Update spin reward
router.put('/spin/rewards/:id', adminAuth, async (req, res) => {
  try {
    const {
      label,
      rewardType,
      value,
      accountId,
      voucherCode,
      voucherDiscount,
      probability,
      color,
      icon,
      isActive,
      stock
    } = req.body;

    const reward = await SpinReward.findById(req.params.id);
    if (!reward) {
      return res.status(404).json({ message: 'Reward không tồn tại' });
    }

    // Check total probability if changing probability or isActive
    if (probability !== undefined || isActive !== undefined) {
      const existingRewards = await SpinReward.find({
        isActive: true,
        _id: { $ne: req.params.id }
      });

      const totalProb = existingRewards.reduce((sum, r) => sum + r.probability, 0);
      const newProb = probability !== undefined ? probability : reward.probability;
      const willBeActive = isActive !== undefined ? isActive : reward.isActive;

      if (willBeActive && totalProb + newProb > 100) {
        return res.status(400).json({
          message: `Tổng xác suất vượt quá 100%. Hiện tại: ${totalProb}%, thêm ${newProb}% sẽ = ${totalProb + newProb}%`
        });
      }
    }

    // Validate rewardType if provided
    if (rewardType !== undefined && !['cash', 'account', 'voucher', 'nothing'].includes(rewardType)) {
      return res.status(400).json({ message: 'RewardType không hợp lệ' });
    }

    // Update fields
    if (label !== undefined) reward.label = label;
    if (rewardType !== undefined) reward.rewardType = rewardType;
    if (value !== undefined) reward.value = value;
    if (accountId !== undefined) reward.accountId = accountId;
    if (voucherCode !== undefined) reward.voucherCode = voucherCode;
    if (voucherDiscount !== undefined) reward.voucherDiscount = voucherDiscount;
    if (probability !== undefined) reward.probability = probability;
    if (color !== undefined) reward.color = color;
    if (icon !== undefined) reward.icon = icon;
    if (isActive !== undefined) reward.isActive = isActive;
    if (stock !== undefined) reward.stock = stock;

    await reward.save();
    await reward.populate('accountId', 'title images price');

    res.json(reward);
  } catch (error) {
    console.error('Update spin reward error:', error);
    res.status(500).json({ message: 'Lỗi server', error: error.message });
  }
});

// Delete spin reward
router.delete('/spin/rewards/:id', adminAuth, async (req, res) => {
  try {
    const reward = await SpinReward.findByIdAndDelete(req.params.id);
    
    if (!reward) {
      return res.status(404).json({ message: 'Reward không tồn tại' });
    }

    res.json({ message: 'Đã xóa reward' });
  } catch (error) {
    console.error('Delete spin reward error:', error);
    res.status(500).json({ message: 'Lỗi server', error: error.message });
  }
});

// Toggle spin feature
router.patch('/spin/toggle', adminAuth, async (req, res) => {
  try {
    const { enabled } = req.body;

    const setting = await SiteSetting.findOneAndUpdate(
      { key: 'spin_enabled' },
      { 
        key: 'spin_enabled',
        value: enabled ? 'true' : 'false',
        type: 'boolean',
        description: 'Bật/tắt tính năng vòng quay'
      },
      { upsert: true, returnDocument: 'after' }
    );

    res.json(setting);
  } catch (error) {
    console.error('Toggle spin error:', error);
    res.status(500).json({ message: 'Lỗi server', error: error.message });
  }
});

// Get all spin history (admin view)
router.get('/spin/history', adminAuth, async (req, res) => {
  try {
    const { page = 1, limit = 50, spinType, userId } = req.query;
    const skip = (page - 1) * limit;

    const filter = {};
    if (spinType) filter.spinType = spinType;
    if (userId) filter.userId = userId;

    const history = await SpinHistory.find(filter)
      .populate('userId', 'username fullName')
      .populate('rewardId', 'label type')
      .populate('accountId', 'title images')
      .sort({ spinAt: -1 })
      .limit(parseInt(limit))
      .skip(skip);

    const total = await SpinHistory.countDocuments(filter);

    res.json({
      history,
      pagination: {
        page: parseInt(page),
        limit: parseInt(limit),
        total,
        pages: Math.ceil(total / limit)
      }
    });
  } catch (error) {
    console.error('Get spin history error:', error);
    res.status(500).json({ message: 'Lỗi server', error: error.message });
  }
});

// ==================== ADMIN MANAGEMENT ====================

// Get all admins
router.get('/admins', adminAuth, async (req, res) => {
  try {
    const admins = await User.find({ role: 'admin' })
      .select('-password')
      .sort({ createdAt: -1 })
      .lean();

    res.json(admins);
  } catch (error) {
    console.error('Get admins error:', error);
    res.status(500).json({ message: 'Lỗi server', error: error.message });
  }
});

// Create new admin
router.post('/admins', adminAuth, async (req, res) => {
  try {
    const { username, password, fullName } = req.body;

    if (!username || !password) {
      return res.status(400).json({ message: 'Username và password là bắt buộc' });
    }

    if (password.length < 6) {
      return res.status(400).json({ message: 'Password phải có ít nhất 6 ký tự' });
    }

    // Check if username already exists
    const existing = await User.findOne({ username: username.toLowerCase() });
    if (existing) {
      return res.status(400).json({ message: 'Username đã tồn tại' });
    }

    const admin = new User({
      username: username.toLowerCase().trim(),
      password,
      fullName: fullName || username,
      role: 'admin',
      isActive: true
    });

    await admin.save();

    const adminObj = admin.toObject();
    delete adminObj.password;

    res.status(201).json(adminObj);
  } catch (error) {
    console.error('Create admin error:', error);
    res.status(500).json({ message: 'Lỗi server', error: error.message });
  }
});

// Delete admin
router.delete('/admins/:id', adminAuth, async (req, res) => {
  try {
    const targetAdmin = await User.findById(req.params.id);

    if (!targetAdmin) {
      return res.status(404).json({ message: 'Admin không tồn tại' });
    }

    if (targetAdmin.role !== 'admin') {
      return res.status(400).json({ message: 'Người dùng này không phải là admin' });
    }

    // Prevent self-deletion
    if (targetAdmin._id.toString() === req.user._id.toString()) {
      return res.status(400).json({ message: 'Không thể xóa chính mình' });
    }

    await User.findByIdAndDelete(req.params.id);

    res.json({ message: 'Đã xóa admin thành công' });
  } catch (error) {
    console.error('Delete admin error:', error);
    res.status(500).json({ message: 'Lỗi server', error: error.message });
  }
});

// ==================== ADMIN ACCESS LOGS ====================

// Get access logs
router.get('/admins/access-logs', adminAuth, async (req, res) => {
  try {
    const { page = 1, limit = 50, adminId, method, path, date, eventType } = req.query;
    const skip = (parseInt(page) - 1) * parseInt(limit);

    const query = {};

    if (adminId) query.adminId = adminId;
    if (method) query.method = method;
    if (path) query.path = { $regex: path, $options: 'i' };
    if (eventType) query.eventType = eventType;

    if (date) {
      const startOfDay = new Date(date);
      startOfDay.setHours(0, 0, 0, 0);
      const endOfDay = new Date(date);
      endOfDay.setHours(23, 59, 59, 999);
      query.createdAt = { $gte: startOfDay, $lte: endOfDay };
    }

    const [logs, total] = await Promise.all([
      AdminAccessLog.find(query)
        .populate('adminId', 'username fullName')
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(parseInt(limit))
        .lean(),
      AdminAccessLog.countDocuments(query)
    ]);

    res.json({
      logs,
      pagination: {
        page: parseInt(page),
        limit: parseInt(limit),
        total,
        pages: Math.ceil(total / parseInt(limit))
      }
    });
  } catch (error) {
    console.error('Get access logs error:', error);
    res.status(500).json({ message: 'Lỗi server', error: error.message });
  }
});

// ==================== DEV SETTINGS ====================
// Cờ dành cho nhà phát triển — chỉ bật/tắt từ trang /phamlongfco/dev-tools
// Hiện tại hỗ trợ: admin_otp_enabled (mặc định 'true')

const DEFAULT_DEV_SETTINGS = {
  admin_otp_enabled: 'true',
};

// GET /api/admin/dev/settings — Trả về object các dev settings
router.get('/dev/settings', adminAuth, async (req, res) => {
  try {
    const stored = await SiteSetting.find({ key: { $in: Object.keys(DEFAULT_DEV_SETTINGS) } });
    const result = { ...DEFAULT_DEV_SETTINGS };
    for (const s of stored) {
      result[s.key] = s.value;
    }
    res.json(result);
  } catch (error) {
    console.error('[DEV SETTINGS] Get error:', error);
    res.status(500).json({ message: 'Lỗi server', error: error.message });
  }
});

// PUT /api/admin/dev/settings — Cập nhật 1 hoặc nhiều dev settings
router.put('/dev/settings', adminAuth, async (req, res) => {
  try {
    const body = req.body || {};
    const entries = Object.entries(body).filter(
      ([key, value]) =>
        Object.prototype.hasOwnProperty.call(DEFAULT_DEV_SETTINGS, key) &&
        value !== undefined &&
        value !== null
    );

    if (entries.length === 0) {
      return res.status(400).json({ message: 'Không có dev setting hợp lệ để cập nhật' });
    }

    const results = [];
    for (const [key, value] of entries) {
      const normalized = String(value);
      const setting = await SiteSetting.findOneAndUpdate(
        { key },
        {
          key,
          value: normalized,
          type: 'boolean',
          description: 'Dev setting',
          updatedAt: new Date(),
        },
        { upsert: true, returnDocument: 'after' }
      );
      results.push({ key, value: setting.value });
    }

    console.log(`[DEV SETTINGS] Updated by ${req.user?.username || 'admin'}:`, results);
    res.json({ message: 'Đã cập nhật dev settings', settings: results });
  } catch (error) {
    console.error('[DEV SETTINGS] Update error:', error);
    res.status(500).json({ message: 'Lỗi server', error: error.message });
  }
});

// ==================== WEBHOOK LOGS ====================

// Get webhook logs with filters and pagination
router.get('/webhook-logs', adminAuth, async (req, res) => {
  try {
    const { 
      page = 1, 
      limit = 50, 
      source, 
      processingStatus, 
      search,
      dateFrom,
      dateTo 
    } = req.query;

    const query = {};
    
    // Filter by source
    if (source) {
      query.source = source;
    }
    
    // Filter by processing status
    if (processingStatus) {
      query.processingStatus = processingStatus;
    }
    
    // Date range filter
    if (dateFrom || dateTo) {
      query.receivedAt = {};
      if (dateFrom) {
        query.receivedAt.$gte = new Date(dateFrom);
      }
      if (dateTo) {
        const endDate = new Date(dateTo);
        endDate.setHours(23, 59, 59, 999);
        query.receivedAt.$lte = endDate;
      }
    }
    
    // Search filter (transaction ID, account number, content)
    if (search) {
      query.$or = [
        { sepayTransactionId: new RegExp(search, 'i') },
        { accountNumber: new RegExp(search, 'i') },
        { content: new RegExp(search, 'i') }
      ];
    }

    const skip = (parseInt(page) - 1) * parseInt(limit);

    const logs = await WebhookLog.find(query)
      .populate('matchedDepositId', 'userId amount status')
      .populate({
        path: 'matchedDepositId',
        populate: {
          path: 'userId',
          select: 'username email'
        }
      })
      .sort({ receivedAt: -1 })
      .skip(skip)
      .limit(parseInt(limit))
      .lean();

    const total = await WebhookLog.countDocuments(query);

    res.json({
      logs,
      pagination: {
        page: parseInt(page),
        limit: parseInt(limit),
        total,
        pages: Math.ceil(total / parseInt(limit))
      }
    });
  } catch (error) {
    console.error('Get webhook logs error:', error);
    res.status(500).json({ message: 'Lỗi server', error: error.message });
  }
});

// Get single webhook log detail
router.get('/webhook-logs/:id', adminAuth, async (req, res) => {
  try {
    const log = await WebhookLog.findById(req.params.id)
      .populate('matchedDepositId')
      .populate({
        path: 'matchedDepositId',
        populate: {
          path: 'userId',
          select: 'username email phone fullName'
        }
      })
      .lean();

    if (!log) {
      return res.status(404).json({ message: 'Webhook log không tồn tại' });
    }

    res.json(log);
  } catch (error) {
    console.error('Get webhook log detail error:', error);
    res.status(500).json({ message: 'Lỗi server', error: error.message });
  }
});

// Get webhook logs statistics
router.get('/webhook-logs-stats', adminAuth, async (req, res) => {
  try {
    const { dateFrom, dateTo } = req.query;
    
    const query = {};
    if (dateFrom || dateTo) {
      query.receivedAt = {};
      if (dateFrom) {
        query.receivedAt.$gte = new Date(dateFrom);
      }
      if (dateTo) {
        const endDate = new Date(dateTo);
        endDate.setHours(23, 59, 59, 999);
        query.receivedAt.$lte = endDate;
      }
    }

    // Count by processing status
    const statusCounts = await WebhookLog.aggregate([
      { $match: query },
      {
        $group: {
          _id: '$processingStatus',
          count: { $sum: 1 }
        }
      }
    ]);

    // Total amount processed (success only)
    const successQuery = { ...query, processingStatus: 'success' };
    const totalAmountProcessed = await WebhookLog.aggregate([
      { $match: successQuery },
      {
        $group: {
          _id: null,
          total: { $sum: '$amount' }
        }
      }
    ]);

    // Count ignored reasons
    const ignoredReasons = await WebhookLog.aggregate([
      { $match: { ...query, processingStatus: 'ignored' } },
      {
        $group: {
          _id: '$processingNote',
          count: { $sum: 1 }
        }
      },
      { $sort: { count: -1 } },
      { $limit: 5 }
    ]);

    const total = await WebhookLog.countDocuments(query);
    const successCount = statusCounts.find(s => s._id === 'success')?.count || 0;

    res.json({
      total,
      successCount,
      successRate: total > 0 ? ((successCount / total) * 100).toFixed(2) : 0,
      statusCounts: statusCounts.reduce((acc, s) => {
        acc[s._id] = s.count;
        return acc;
      }, {}),
      totalAmountProcessed: totalAmountProcessed[0]?.total || 0,
      ignoredReasons
    });
  } catch (error) {
    console.error('Get webhook logs stats error:', error);
    res.status(500).json({ message: 'Lỗi server', error: error.message });
  }
});

export default router;
