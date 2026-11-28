/**
 * Helper múi giờ Việt Nam (Asia/Ho_Chi_Minh = UTC+7, không có DST).
 *
 * Server lưu mọi mốc thời gian theo UTC (Date). Mọi báo cáo thống kê đều
 * cần gom nhóm theo "ngày Việt Nam" — tức là ngày theo giờ VN, không phải
 * ngày UTC. Ví dụ: 01:00 ngày 29/11 giờ VN = 18:00 ngày 28/11 UTC.
 *
 * Vì VN cố định UTC+7 (không đổi DST), ta dùng cách đơn giản & chắc chắn:
 * cộng 7 tiếng vào timestamp rồi đọc phần ngày theo UTC.
 */

export const VN_OFFSET_HOURS = 7;
const VN_OFFSET_MS = VN_OFFSET_HOURS * 60 * 60 * 1000;

/**
 * Trả về Date "ảo" = thời điểm đó nhưng đã dịch sang giờ VN (đọc bằng
 * các hàm getUTC* sẽ ra đúng ngày/giờ theo Việt Nam).
 * @param {Date|number|string} [date]
 * @returns {Date}
 */
export function toVNDate(date = new Date()) {
  const d = date instanceof Date ? date : new Date(date);
  return new Date(d.getTime() + VN_OFFSET_MS);
}

/**
 * Khoá ngày theo giờ VN, định dạng 'YYYY-MM-DD'.
 * @param {Date|number|string} [date]
 * @returns {string}
 */
export function vnDateKey(date = new Date()) {
  return toVNDate(date).toISOString().slice(0, 10);
}

/**
 * Khoá tháng theo giờ VN, định dạng 'YYYY-MM'.
 * @param {Date|number|string} [date]
 * @returns {string}
 */
export function vnMonthKey(date = new Date()) {
  return toVNDate(date).toISOString().slice(0, 7);
}

/**
 * Khoá năm theo giờ VN, định dạng 'YYYY'.
 * @param {Date|number|string} [date]
 * @returns {string}
 */
export function vnYearKey(date = new Date()) {
  return toVNDate(date).toISOString().slice(0, 4);
}

/**
 * Tuần ISO theo giờ VN, định dạng 'YYYY-Www' (vd: 2026-W48).
 * Tuần ISO bắt đầu thứ Hai và tuần 1 là tuần có ngày 4 tháng 1.
 * @param {Date|number|string} date
 * @returns {string}
 */
export function vnWeekKey(date = new Date()) {
  const vn = toVNDate(date);
  // Lấy ngày UTC tương ứng (đã dịch giờ VN) rồi chuẩn hoá về thứ Hai.
  const day = (vn.getUTCDay() + 6) % 7; // 0 = Thứ Hai ... 6 = Chủ Nhật
  vn.setUTCDate(vn.getUTCDate() - day + 3); // về thứ Tư của tuần đó
  const isoYear = vn.getUTCFullYear();
  const firstThursday = new Date(Date.UTC(isoYear, 0, 4));
  const ftDay = (firstThursday.getUTCDay() + 6) % 7;
  firstThursday.setUTCDate(firstThursday.getUTCDate() - ftDay + 3);
  const week = 1 + Math.round((vn.getTime() - firstThursday.getTime()) / (7 * 24 * 3600 * 1000));
  return `${isoYear}-W${String(week).padStart(2, '0')}`;
}

/**
 * Thành phần giờ VN của một thời điểm.
 * @param {Date|number|string} [date]
 * @returns {{hour:number, minute:number, second:number}}
 */
export function vnTimeParts(date = new Date()) {
  const vn = toVNDate(date);
  return {
    hour: vn.getUTCHours(),
    minute: vn.getUTCMinutes(),
    second: vn.getUTCSeconds(),
  };
}

/**
 * Khoá theo granularity ('day' | 'week' | 'month' | 'year').
 * @param {Date|number|string} date
 * @param {'day'|'week'|'month'|'year'} granularity
 * @returns {string}
 */
export function vnBucketKey(date, granularity = 'day') {
  switch (granularity) {
    case 'week':
      return vnWeekKey(date);
    case 'month':
      return vnMonthKey(date);
    case 'year':
      return vnYearKey(date);
    case 'day':
    default:
      return vnDateKey(date);
  }
}

/**
 * Khoá ngày 'YYYY-MM-DD' → Date bắt đầu ngày đó (00:00 giờ VN = 17:00 UTC hôm trước).
 * @param {string} dateKey
 * @returns {Date}
 */
export function vnDayStart(dateKey) {
  const [y, m, d] = dateKey.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d) - VN_OFFSET_MS);
}

/**
 * Khoá ngày 'YYYY-MM-DD' → Date kết thúc ngày đó (23:59:59.999 giờ VN).
 * @param {string} dateKey
 * @returns {Date}
 */
export function vnDayEnd(dateKey) {
  const [y, m, d] = dateKey.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + 1) - VN_OFFSET_MS - 1);
}
