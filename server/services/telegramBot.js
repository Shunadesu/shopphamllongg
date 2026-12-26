import { Bot } from 'node-telegram-bot-api';
import { run } from 'node-telegram-bot-api/node';

import DepositRequest from '../models/DepositRequest.js';
import User from '../models/User.js';
import BankAccount from '../models/BankAccount.js';
import { calculateSpinsAwarded } from '../utils/spinLogic.js';
import { getAdminChatIds } from '../utils/telegramChatIds.js';
import { recordDepositApproved } from './dailyStats.js';

let bot = null;
let adminChatIds = [];

// Dedupe thông báo bị chặn / IP lạ theo user+IP trong 5 phút để tránh spam
// khi cùng một IP liên tục gọi API admin hoặc gửi lại OTP.
const blockedNotifyCache = new Map();
const BLOCKED_NOTIFY_TTL_MS = 5 * 60 * 1000;

/**
 * Escape HTML để an toàn khi nhét vào caption/text Telegram
 * (tránh lỗi parse khi username/title chứa ký tự đặc biệt như &, <, >)
 */
function escapeHtml(value) {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/**
 * Khởi tạo Telegram bot
 */
export async function initTelegramBot() {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  adminChatIds = getAdminChatIds();

  if (!token || adminChatIds.length === 0) {
    console.warn('⚠️  Telegram bot not configured. Set TELEGRAM_BOT_TOKEN and TELEGRAM_ADMIN_CHAT_ID (or TELEGRAM_ADMIN_CHAT_IDS) in .env');
    return;
  }

  try {
    bot = new Bot(token);
    
    // Handle /start command
    bot.command('start', async (ctx) => {
      const chatId = ctx.chat.id;
      const username = ctx.from?.username || ctx.from?.first_name || 'User';
      const isAdmin = adminChatIds.includes(chatId.toString());
      
      const welcomeMessage = `
👋 Xin chào <b>${username}</b>!

🤖 Đây là bot thông báo nạp tiền của <b>Shop Luân Huỳnh</b>

${isAdmin ? '✅ Bạn là Admin - Bạn sẽ nhận được thông báo khi có yêu cầu nạp tiền mới!' : '⚠️ Bot này chỉ dành cho Admin.'}

📌 <b>Chat ID của bạn:</b> <code>${chatId}</code>

${isAdmin ? '' : '\n💡 Nếu bạn là Admin, hãy thêm Chat ID trên vào biến TELEGRAM_ADMIN_CHAT_IDS trong file .env (nhiều admin phân tách bằng dấu phẩy).'}
      `.trim();

      await ctx.reply(welcomeMessage, { parse_mode: 'HTML' });
      
      console.log(`📱 User ${username} (${chatId}) started bot`);
    });
    
    // Handle callback queries from inline buttons
    bot.on('callback_query', handleCallbackQuery);

    // Error handler
    bot.catch((err) => {
      console.error('❌ Telegram bot error:', err);
    });

    // Start polling in background (non-blocking)
    bot.startPolling();
    
    console.log('✅ Telegram bot initialized and polling started');
  } catch (error) {
    console.error('❌ Failed to initialize Telegram bot:', error.message);
  }
}

/**
 * Gửi một message tới tất cả admin chat ID đã cấu hình.
 * Lỗi ở một admin không chặn các admin còn lại.
 *
 * @param {Object} payload - Payload của bot.api.sendMessage (không gồm chat_id)
 * @returns {Promise<number>} số admin nhận thành công
 */
async function sendToAdmins(payload) {
  if (!bot || adminChatIds.length === 0) return 0;

  const results = await Promise.allSettled(
    adminChatIds.map((chat_id) => bot.api.sendMessage({ chat_id, ...payload }))
  );

  let sent = 0;
  results.forEach((r, i) => {
    if (r.status === 'fulfilled') {
      sent += 1;
    } else {
      console.error(`❌ Telegram send failed for ${adminChatIds[i]}:`, r.reason?.message || r.reason);
    }
  });
  return sent;
}

/**
 * Gửi thông báo deposit mới đến admin
 */
export async function sendDepositNotification(deposit) {
  if (!bot || adminChatIds.length === 0) {
    return; // Bot not configured, skip silently
  }

  try {
    // Populate user and bank data
    const depositData = await DepositRequest.findById(deposit._id)
      .populate('userId', 'username fullName email phone')
      .populate('bankAccountId', 'bankName accountName accountNumber');

    if (!depositData) {
      console.error('Deposit not found:', deposit._id);
      return;
    }

    const user = depositData.userId;
    const bank = depositData.bankAccountId;
    const isCard = depositData.depositMethod === 'card';

    // Dòng IP cho admin — giúp phát hiện lệnh nạp spam / trùng IP khi duyệt.
    const ipLine = depositData.ipAddress
      ? `🌐 <b>IP tạo lệnh nạp:</b> <code>${depositData.ipAddress}</code>`
      : `🌐 <b>IP tạo lệnh nạp:</b> N/A (lệnh nạp cũ)`;
    const uaLine = depositData.ipUserAgent
      ? `🖥 <b>Thiết bị:</b> ${depositData.ipUserAgent}`
      : '';

    // Format message
    const message = isCard
      ? `
🃏 <b>YÊU CẦU NẠP THẺ CÀO MỚI</b>

━━━━━━━━━━━━━━━━━━
📌 <b>Mã GD:</b> <code>#${depositData._id.toString().slice(-8).toUpperCase()}</code>

👤 <b>Người dùng:</b>
   • Username: <b>${user?.username || 'N/A'}</b>
   • Họ tên: ${user?.fullName || 'N/A'}
   • SĐT: ${user?.phone || 'N/A'}

💳 <b>Loại thẻ:</b> <b>${(depositData.cardType || '').toUpperCase()}</b>

🎫 <b>Số serial:</b> <code>${depositData.cardSerial || 'N/A'}</code>
🔑 <b>Mã thẻ:</b> <code>${depositData.cardCode || 'N/A'}</code>

💰 <b>Mệnh giá thẻ:</b> <b>${(depositData.faceAmount ?? depositData.amount).toLocaleString('vi-VN')}đ</b>
📈 <b>Tỷ lệ quy đổi:</b> <b>${depositData.exchangeRate ?? '?'}%</b>
💵 <b>User nhận được:</b> <b>${depositData.receivedAmount?.toLocaleString('vi-VN') || depositData.amount?.toLocaleString('vi-VN')}đ</b>

${ipLine}
${uaLine}

⏰ <b>Thời gian:</b> ${new Date(depositData.createdAt).toLocaleString('vi-VN', {
          timeZone: 'Asia/Ho_Chi_Minh',
          year: 'numeric',
          month: '2-digit',
          day: '2-digit',
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit'
        })}
━━━━━━━━━━━━━━━━━━
      `.trim()
      : `
🔔 <b>YÊU CẦU NẠP TIỀN MỚI</b>

━━━━━━━━━━━━━━━━━━
📌 <b>Mã GD:</b> <code>#${depositData._id.toString().slice(-8).toUpperCase()}</code>

👤 <b>Người dùng:</b>
   • Username: <b>${user?.username || 'N/A'}</b>
   • Họ tên: ${user?.fullName || 'N/A'}


💰 <b>Số tiền:</b> <b>${depositData.amount.toLocaleString('vi-VN')}đ</b>

🏦 <b>Ngân hàng nhận:</b>
   • ${bank?.bankName || 'N/A'}
   • ${bank?.accountName || 'N/A'}
   • STK: <code>${bank?.accountNumber || 'N/A'}</code>

📝 <b>Nội dung CK:</b> <code>${depositData.transferNote || 'N/A'}</code>

${ipLine}
${uaLine}

⏰ <b>Thời gian:</b> ${new Date(depositData.createdAt).toLocaleString('vi-VN', {
          timeZone: 'Asia/Ho_Chi_Minh',
          year: 'numeric',
          month: '2-digit',
          day: '2-digit',
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit'
        })}
━━━━━━━━━━━━━━━━━━
      `.trim();

    // Inline keyboard with approve/reject buttons
    const keyboard = {
      inline_keyboard: [
        [
          {
            text: '✅ Xác nhận',
            callback_data: `approve_${depositData._id}`
          },
          {
            text: '❌ Từ chối',
            callback_data: `reject_${depositData._id}`
          }
        ]
      ]
    };

    await sendToAdmins({
      text: message,
      parse_mode: 'HTML',
      reply_markup: keyboard
    });

    console.log(`✅ Telegram notification sent for ${isCard ? 'card' : 'bank'} deposit:`, depositData._id);
  } catch (error) {
    console.error('❌ Failed to send Telegram notification:', error.message);
  }
}

/**
 * Xử lý callback query từ inline buttons
 */
async function handleCallbackQuery(ctx) {
  const chatId = ctx.chat.id;
  const messageId = ctx.callbackQuery.message.message_id;
  const callbackData = ctx.callbackQuery.data;

  // Verify it's from an admin chat
  if (!adminChatIds.includes(chatId.toString())) {
    await ctx.answerCallbackQuery({
      text: '❌ Unauthorized',
      show_alert: true
    });
    return;
  }

  try {
    // Parse callback data: "approve_depositId" or "reject_depositId"
    const [action, depositId] = callbackData.split('_');

    if (!['approve', 'reject'].includes(action) || !depositId) {
      await ctx.answerCallbackQuery({
        text: '❌ Invalid action',
        show_alert: true
      });
      return;
    }

    // Find deposit
    const deposit = await DepositRequest.findById(depositId)
      .populate('userId', 'username balance');

    if (!deposit) {
      await ctx.answerCallbackQuery({
        text: '❌ Không tìm thấy yêu cầu nạp tiền',
        show_alert: true
      });
      return;
    }

    // Check if already processed
    if (deposit.status !== 'pending') {
      await ctx.answerCallbackQuery({
        text: `⚠️ Yêu cầu này đã được xử lý (${deposit.status})`,
        show_alert: true
      });
      return;
    }

    // Process deposit
    if (action === 'approve') {
      // Approve and add balance to user
      deposit.status = 'approved';
      deposit.processedAt = new Date();
      
      const user = await User.findById(deposit.userId);
      let spinsAwarded = 0;
      
      if (user) {
        // Award spins based on cumulative deposit (mỗi 200k = 1 lượt, cộng dồn)
        const prevTotalDeposited = user.totalDeposited || 0;
        const newTotalDeposited = prevTotalDeposited + deposit.amount;
        spinsAwarded = calculateSpinsAwarded(prevTotalDeposited, newTotalDeposited);
        
        // Update user (same way as admin panel)
        user.balance += deposit.amount;
        user.totalDeposited = newTotalDeposited;
        user.spins = (user.spins || 0) + spinsAwarded;
        await user.save();
        
        console.log(`✅ Deposit ${depositId} approved via Telegram - User received ${spinsAwarded} spins (balance: ${user.balance}, totalDeposited: ${user.totalDeposited}, spins: ${user.spins})`);
      }

      await deposit.save();

      // === Thống kê: ghi nhận 1 lượt nạp + tổng tiền nạp ===
      recordDepositApproved(deposit).catch((err) =>
        console.error('dailyStats recordDepositApproved error:', err.message)
      );

      // Update message with spin info
      const updatedMessage = ctx.callbackQuery.message.text + `\n\n✅ <b>ĐÃ DUYỆT</b>\n⏰ ${new Date().toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })}\n👤 Xử lý từ Telegram${spinsAwarded > 0 ? `\n🎡 Nhận thêm: <b>${spinsAwarded} lượt quay</b>` : ''}`;
      
      await bot.api.editMessageText({
        chat_id: chatId,
        message_id: messageId,
        text: updatedMessage,
        parse_mode: 'HTML'
      });

      await ctx.answerCallbackQuery({
        text: '✅ Đã duyệt yêu cầu nạp tiền'
      });

    } else if (action === 'reject') {
      // Reject deposit
      deposit.status = 'rejected';
      deposit.processedAt = new Date();
      deposit.adminNote = 'Từ chối từ Telegram';
      await deposit.save();

      // Update message
      const updatedMessage = ctx.callbackQuery.message.text + `\n\n❌ <b>ĐÃ TỪ CHỐI</b>\n⏰ ${new Date().toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })}\n👤 Xử lý từ Telegram`;
      
      await bot.api.editMessageText({
        chat_id: chatId,
        message_id: messageId,
        text: updatedMessage,
        parse_mode: 'HTML'
      });

      await ctx.answerCallbackQuery({
        text: '❌ Đã từ chối yêu cầu nạp tiền'
      });

      console.log(`❌ Deposit ${depositId} rejected via Telegram`);
    }

  } catch (error) {
    console.error('❌ Error handling callback query:', error);
    await ctx.answerCallbackQuery({
      text: `❌ Lỗi: ${error.message}`,
      show_alert: true
    });
  }
}

/**
 * Gửi thông báo đơn hàng mua thành công đến admin Telegram.
 * Mỗi account trong đơn gửi 1 ảnh (ảnh đầu tiên) kèm caption chứa mã tài khoản.
 * Nếu account không có ảnh hoặc Telegram không fetch được ảnh → fallback text.
 *
 * @param {Object} params
 * @param {Object} params.order - Order doc (đã populate items.accountId + userId)
 *                                hoặc plain object từ .lean()
 * @param {string} [params.publicBaseUrl] - Base URL build URL tuyệt đối cho ảnh
 *                                          (mặc định lấy từ PUBLIC_BASE_URL env,
 *                                          fallback https://phamlongfco.online)
 */
export async function sendPurchaseNotification({ order, publicBaseUrl, ip = '', userAgent = '' } = {}) {
  if (!bot || adminChatIds.length === 0) return;
  if (!order || !Array.isArray(order.items) || order.items.length === 0) return;

  const baseUrl = publicBaseUrl
    || process.env.PUBLIC_BASE_URL
    || 'https://phamlongfco.online';

  try {
    // === Resolve buyer info ===
    let userInfo = null;
    const rawUser = order.userId;
    if (rawUser && typeof rawUser === 'object' && (rawUser.username || rawUser.fullName)) {
      // đã populate
      userInfo = rawUser;
    } else if (rawUser) {
      // chưa populate → fetch
      try {
        userInfo = await User.findById(rawUser)
          .select('username fullName email phone')
          .lean();
      } catch (e) {
        console.warn('[Telegram] Cannot load buyer info:', e.message);
      }
    }

    const buyerLine = userInfo
      ? `👤 Người mua: <b>${escapeHtml(userInfo.username)}</b>` +
        (userInfo.fullName ? ` <i>(${escapeHtml(userInfo.fullName)})</i>` : '')
      : '👤 Người mua: <i>không rõ</i>';

    const formatAmount = (value) => `${(Number(value) || 0).toLocaleString('vi-VN')}đ`;
    const getAccountPrice = (item) => Number(item.price ?? item.accountId?.price) || 0;

    const orderLine = `🧾 Mã đơn: <code>${escapeHtml(order.orderNumber)}</code>`;
    const totalLine = `💵 Tổng tiền: <b>${formatAmount(order.totalAmount)}</b>`;
    const timeLine = `⏰ ${new Date().toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })}`;
    const ipLine = ip ? `🌐 <b>IP mua:</b> <code>${escapeHtml(ip)}</code>` : '';
    const uaLine = userAgent ? `🖥 <b>Thiết bị:</b> ${escapeHtml(userAgent)}` : '';

    // === Chi tiết từng tài khoản ngay trong tin nhắn ĐƠN HÀNG MỚI ===
    const accountDetailLines = order.items
      .map((item, idx) => {
        const acc = item.accountId;
        if (!acc) return null;

        const idxLabel = order.items.length > 1 ? `${idx + 1}. ` : '';
        const lines = [
          `${idxLabel}📦 Tên acc: <b>${escapeHtml(acc.title || '(không tên)')}</b>`,
        ];
        if (acc.categoryId?.name) {
          lines.push(`   🗂️ Danh mục: ${escapeHtml(acc.categoryId.name)}`);
        }
        lines.push(
          `   🔖 Mã acc: <code>${escapeHtml(acc.code || '(chưa có mã)')}</code>`,
          `   💰 Giá tài khoản: <b>${formatAmount(getAccountPrice(item))}</b>`
        );
        return lines.join('\n');
      })
      .filter(Boolean);

    const detailsBlock = accountDetailLines.length > 0
      ? ['━━━━━━━━━━━━━━━━━━', ...accountDetailLines].join('\n')
      : '';

    // === Gửi header trước ===
    const header = [
      '🛒 <b>ĐƠN HÀNG MỚI</b>',
      '━━━━━━━━━━━━━━━━━━',
      orderLine,
      buyerLine,
      totalLine,
      ipLine,
      uaLine,
      `📦 Số tài khoản: <b>${order.items.length}</b>`,
      detailsBlock,
      timeLine,
    ].filter(Boolean).join('\n');

    // Telegram giới hạn 4096 ký tự cho mỗi message
    const finalHeader = header.length > 4090 ? header.slice(0, 4090) + '...' : header;

    await sendToAdmins({
      text: finalHeader,
      parse_mode: 'HTML',
    });

    // === Mỗi item: gửi 1 photo + caption ===
    const totalItems = order.items.length;
    for (let i = 0; i < totalItems; i++) {
      const item = order.items[i];
      const acc = item.accountId;
      if (!acc) continue;

      const nameLine = `📦 Tên acc: <b>${escapeHtml(acc.title || '(không tên)')}</b>`;
      const codeLine = `🔖 Mã acc: <code>${escapeHtml(acc.code || '(chưa có mã)')}</code>`;
      const categoryLine = acc.categoryId?.name
        ? `🗂️ Danh mục: ${escapeHtml(acc.categoryId.name)}`
        : '';
      const priceLine = `💰 Giá tài khoản: <b>${formatAmount(getAccountPrice(item))}</b>`;
      const orderRefLine = `🧾 Mã đơn: <code>${escapeHtml(order.orderNumber)}</code>`;
      const idxLine = totalItems > 1 ? `\n<i>(${i + 1}/${totalItems})</i>` : '';

      const caption = [orderRefLine, nameLine, codeLine, categoryLine, priceLine, idxLine]
        .filter(Boolean)
        .join('\n');

      // Telegram caption giới hạn 1024 chars — cắt nếu vượt
      const finalCaption = caption.length > 1024 ? caption.slice(0, 1020) + '...' : caption;

      const rawFirstImage = Array.isArray(acc.images)
        ? acc.images.find((img) => typeof img === 'string' && img.trim())
        : (typeof acc.images?.[0] === 'string' ? acc.images[0] : '');
      const photoUrl = rawFirstImage
        ? (rawFirstImage.startsWith('http')
            ? rawFirstImage
            : `${baseUrl.replace(/\/+$/, '')}${rawFirstImage.startsWith('/') ? '' : '/'}${rawFirstImage}`)
        : null;

      // Gửi tới từng admin: ưu tiên photo, fallback text nếu ảnh lỗi/không có.
      const results = await Promise.allSettled(
        adminChatIds.map(async (chat_id) => {
          if (photoUrl) {
            try {
              await bot.api.sendPhoto({
                chat_id,
                photo: photoUrl,
                caption: finalCaption,
                parse_mode: 'HTML',
              });
              return;
            } catch (photoErr) {
              // Telegram không fetch được ảnh → fallback text
              console.warn(
                `[Telegram] sendPhoto failed for order ${order.orderNumber} item ${i} (chat ${chat_id}):`,
                photoErr.message
              );
            }
          }

          await bot.api.sendMessage({
            chat_id,
            text: finalCaption,
            parse_mode: 'HTML',
          });
        })
      );

      results.forEach((r, idx) => {
        if (r.status === 'rejected') {
          console.error(
            `❌ Telegram purchase item send failed for ${adminChatIds[idx]}:`,
            r.reason?.message || r.reason
          );
        }
      });

      // Tránh flood limit (30 msg/s nhưng an toàn với 50ms gap)
      if (i < totalItems - 1) {
        await new Promise((r) => setTimeout(r, 50));
      }
    }

    console.log(`✅ Telegram purchase notification sent for order ${order.orderNumber}`);
  } catch (error) {
    console.error('❌ Failed to send Telegram purchase notification:', error.message);
  }
}

/**
 * Gửi một message HTML bất kỳ tới chat của admin.
 *
 * Dùng chung cho các báo cáo định kỳ (vd: báo cáo cuối ngày trong
 * `services/dailyReport.js`) mà không cần lặp lại logic khởi tạo bot.
 *
 * @param {string} text - Nội dung (hỗ trợ HTML của Telegram)
 * @param {Object} [options]
 * @param {boolean} [options.silent=true] - true → không log lỗi ra console khi bot chưa cấu hình
 * @returns {Promise<boolean>} true nếu gửi thành công
 */
export async function sendTelegramMessage(text, { silent = true } = {}) {
  if (!bot || adminChatIds.length === 0) {
    if (!silent) {
      console.warn('⚠️ Telegram bot chưa được cấu hình — bỏ qua gửi message.');
    }
    return false;
  }

  const sent = await sendToAdmins({
    text,
    parse_mode: 'HTML',
  });
  return sent > 0;
}

/**
 * Gửi thông báo đăng nhập/truy cập admin qua Telegram.
 * Không đưa password, OTP hay token vào nội dung.
 *
 * @param {Object} params
 * @param {Object} params.user - User doc/object (chỉ dùng username/_id)
 * @param {string} params.ip
 * @param {'login_success'|'access_blocked'|'ip_verification_sent'|'ip_approved'|'request'} params.eventType
 * @param {string} [params.reason]
 * @returns {Promise<boolean>}
 */
export async function notifyAdminAccess({ user, ip = '', eventType = 'request', reason = '' } = {}) {
  const username = user?.username || 'unknown';
  const isBlocked = eventType === 'access_blocked';
  const isNewIpNotice = eventType === 'ip_verification_sent';

  if (isBlocked || isNewIpNotice) {
    const now = Date.now();
    const key = `${user?._id || username}|${ip}`;
    const lastSentAt = blockedNotifyCache.get(key);

    if (lastSentAt && now - lastSentAt < BLOCKED_NOTIFY_TTL_MS) return false;

    blockedNotifyCache.set(key, now);

    // Dọn các key cũ để Map không tăng vô hạn theo thời gian.
    if (blockedNotifyCache.size > 500) {
      for (const [cacheKey, sentAt] of blockedNotifyCache) {
        if (now - sentAt >= BLOCKED_NOTIFY_TTL_MS) blockedNotifyCache.delete(cacheKey);
      }
    }
  }

  const title = eventType === 'login_success'
    ? '✅ ĐĂNG NHẬP ADMIN THÀNH CÔNG'
    : isBlocked
      ? '⛔ TRUY CẬP ADMIN BỊ CHẶN'
      : isNewIpNotice
        ? '⚠️ IP MỚI ĐĂNG NHẬP — ĐÃ GỬI OTP XÁC MINH'
        : eventType === 'ip_approved'
          ? '🔓 IP MỚI ĐÃ ĐƯỢC THÊM VÀO DANH SÁCH CHO PHÉP'
          : '🔐 TRUY CẬP ADMIN';

  const timeLine = new Date().toLocaleString('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    hour12: false,
  });

  const lines = [
    `<b>${title}</b>`,
    `👤 Admin: <b>${escapeHtml(username)}</b>`,
    `🌐 IP: <code>${escapeHtml(ip || 'unknown')}</code>`,
    `⏰ Thời gian: ${timeLine}`,
  ];

  if (reason) lines.push(`📝 Lý do: ${escapeHtml(reason)}`);

  return sendTelegramMessage(lines.join('\n'));
}

// Dedupe cảnh báo IP mới khi xem/copy credentials theo user+IP+action (5 phút).
const credentialNotifyCache = new Map();
const CREDENTIAL_NOTIFY_TTL_MS = 5 * 60 * 1000;

/**
 * Cảnh báo khi người mua xem/copy credentials từ IP chưa từng thấy.
 * Chỉ gửi cho các lượt isNewIp; lượt cùng IP đã quen không gọi hàm này.
 * Không bao giờ đưa username/password của tài khoản game vào nội dung.
 */
export async function notifyCredentialAccess({ user, order, account, action = 'reveal', ip = '', userAgent = '' } = {}) {
  const now = Date.now();
  const key = `${user?._id || user?.username || 'unknown'}|${ip}|${action}`;
  const lastSentAt = credentialNotifyCache.get(key);
  if (lastSentAt && now - lastSentAt < CREDENTIAL_NOTIFY_TTL_MS) return false;
  credentialNotifyCache.set(key, now);
  if (credentialNotifyCache.size > 500) {
    for (const [k, ts] of credentialNotifyCache) {
      if (now - ts >= CREDENTIAL_NOTIFY_TTL_MS) credentialNotifyCache.delete(k);
    }
  }

  const actionLabel = action === 'copy' ? 'COPY' : 'XEM';
  const timeLine = new Date().toLocaleString('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    hour12: false,
  });

  const lines = [
    `⚠️ <b>IP MỚI ĐỌC THÔNG TIN TÀI KHOẢN (${actionLabel})</b>`,
    `👤 Người mua: <b>${escapeHtml(user?.username || 'unknown')}</b>`,
    `🧾 Mã đơn: <code>${escapeHtml(order?.orderNumber || 'N/A')}</code>`,
    `📦 Mã acc: <code>${escapeHtml(account?.code || 'N/A')}</code>`,
    `🌐 IP hiện tại: <code>${escapeHtml(ip || 'unknown')}</code>`,
    userAgent ? `🖥 Thiết bị: ${escapeHtml(userAgent)}` : '',
    `⏰ Thời gian: ${timeLine}`,
  ].filter(Boolean);

  return sendTelegramMessage(lines.join('\n'));
}

/**
 * Báo kết quả kiểm tra đăng nhập tài khoản kho (tự động hoặc xác nhận tay).
 * Chỉ gửi metadata + lý do, KHÔNG BAO GIỜ gửi username/password/password2/OTP.
 *
 * @param {Object} params
 * @param {Object} params.account - GameAccount doc/object
 * @param {{status: string, reason?: string, durationMs?: number}} params.result
 * @param {'auto'|'manual'} [params.method]
 * @param {Object} [params.admin] - User doc/object (chỉ dùng username)
 */
export async function notifyAccountVerification({ account, result = {}, method = 'auto', admin = null } = {}) {
  const status = result.status || 'error';
  const title = ['ok', 'manual_ok'].includes(status)
    ? '✅ KIỂM TRA ĐĂNG NHẬP THÀNH CÔNG'
    : status === 'needs_manual'
      ? '⚠️ CẦN XÁC MINH ĐĂNG NHẬP THỦ CÔNG'
      : status === 'error'
        ? '⚠️ LỖI KIỂM TRA ĐĂNG NHẬP TỰ ĐỘNG'
        : '❌ KIỂM TRA ĐĂNG NHẬP THẤT BẠI';

  const timeLine = new Date().toLocaleString('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    hour12: false,
  });

  const lines = [
    `<b>${title}</b>`,
    `🔖 Mã acc: <code>${escapeHtml(account?.code || 'N/A')}</code>`,
    `📦 Tên acc: <b>${escapeHtml(account?.title || '(không tên)')}</b>`,
  ];

  if (account?.categoryId?.name) {
    lines.push(`🗂️ Danh mục: ${escapeHtml(account.categoryId.name)}`);
  }
  lines.push(`🔧 Hình thức: ${method === 'manual' ? 'Xác nhận thủ công' : 'Tự động (Playwright)'}`);
  lines.push(`📝 Kết quả: ${escapeHtml(result.reason || status)}`);
  if (Number.isFinite(result.durationMs)) {
    lines.push(`⏱ Thời gian kiểm tra: ${result.durationMs}ms`);
  }
  if (admin?.username) {
    lines.push(`👤 Thực hiện bởi: <b>${escapeHtml(admin.username)}</b>`);
  }
  lines.push(`🕒 ${timeLine}`);

  return sendTelegramMessage(lines.join('\n'));
}

export default bot;
