/**
 * Parse danh sách chat ID admin từ chuỗi cấu hình.
 * Hỗ trợ phân tách bằng dấu phẩy, khoảng trắng hoặc dấu chấm phẩy.
 * Tự loại bỏ giá trị rỗng và trùng lặp.
 *
 * @param {string|undefined|null} raw
 * @returns {string[]}
 */
export function parseAdminChatIds(raw) {
  return [...new Set(String(raw || '')
    .split(/[,\s;]+/)
    .map((s) => s.trim())
    .filter(Boolean))];
}

/**
 * Lấy danh sách chat ID admin từ biến môi trường.
 * Ưu tiên TELEGRAM_ADMIN_CHAT_IDS (nhiều admin), fallback TELEGRAM_ADMIN_CHAT_ID
 * để tương thích ngược với cấu hình cũ.
 *
 * @returns {string[]}
 */
export function getAdminChatIds() {
  return parseAdminChatIds(
    process.env.TELEGRAM_ADMIN_CHAT_IDS || process.env.TELEGRAM_ADMIN_CHAT_ID
  );
}
