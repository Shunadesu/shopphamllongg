import { useState, useEffect } from 'react';
import { FiPhone, FiChevronLeft, FiChevronRight } from 'react-icons/fi';
import { useSettings } from '../hooks/useSettings';
import { useRecentActivity } from '../hooks/useRecentActivity';

/**
 * Dải thông báo giao dịch nằm trên Header, trôi lên theo trang khi cuộn.
 *
 * Ưu tiên dữ liệu thật từ /api/activity/recent (lệnh nạp đã duyệt + tài khoản
 * FCO đã bán). Khi chưa có dữ liệu hoặc API lỗi, dùng dữ liệu mẫu để dải
 * thông báo vẫn sinh động. Mỗi thông báo tự xoay sau ~4 giây hoặc chuyển tay
 * bằng nút ‹ ›.
 */
const FALLBACK_ITEMS = [
  { type: 'deposit', name: 'hoan***01', amount: 200000 },
  { type: 'purchase', name: 'minh***88', accountTitle: 'Team MU 48b TỶ' },
  { type: 'deposit', name: 'linh***22', amount: 100000 },
  { type: 'purchase', name: 'tuan***17', accountTitle: 'ACC 68 TỶ BP TRẮNG' },
  { type: 'deposit', name: 'tuan***17', amount: 1000000 },
  { type: 'purchase', name: 'phuc***09', accountTitle: '1V TCSS ( Miniface )' },
  { type: 'deposit', name: 'phuc***09', amount: 300000 },
  { type: 'purchase', name: 'anh***54', accountTitle: 'ACC 2640 FC' },
  { type: 'deposit', name: 'anh***54', amount: 50000 },
  { type: 'deposit', name: 'ngoc***76', amount: 2000000 },
  { type: 'purchase', name: 'ngoc***76', accountTitle: '1V BI LẮC T12' },
  { type: 'deposit', name: 'dung***33', amount: 150000 },
];

const ROTATE_INTERVAL_MS = 4000;

const formatCurrency = (amount) =>
  new Intl.NumberFormat('vi-VN').format(Number(amount) || 0) + 'đ';

const formatMessage = (item) => {
  const name = item?.name || 'khách hàng';
  if (item?.type === 'purchase') {
    return `${name} đã mua tài khoản FCO "${item.accountTitle || 'FCO'}" thành công`;
  }
  return `${name} đã nạp ${formatCurrency(item?.amount)} thành công`;
};

const DepositTicker = () => {
  const { data: settings } = useSettings();
  const recentActivity = useRecentActivity();
  const items = recentActivity.length > 0 ? recentActivity : FALLBACK_ITEMS;
  const [index, setIndex] = useState(0);
  const total = items.length;

  useEffect(() => {
    if (total <= 1) return undefined;
    const timer = setInterval(() => {
      setIndex((i) => (i + 1) % total);
    }, ROTATE_INTERVAL_MS);
    return () => clearInterval(timer);
  }, [total]);

  const current = items[index % total];
  const message = formatMessage(current);
  const isPurchase = current?.type === 'purchase';

  const goPrev = () => setIndex((i) => (i - 1 + total) % total);
  const goNext = () => setIndex((i) => (i + 1) % total);

  const phone = settings?.contactPhone || '';
  const telHref = phone ? `tel:${phone.replace(/[^\d+]/g, '')}` : '';

  return (
    <div
      role="region"
      aria-label="Thông báo"
      className="relative w-full h-8 shrink-0 bg-slate-900 border-b border-slate-800 text-slate-200"
    >
      <div className="container-custom h-full flex items-center justify-between gap-2">
        {/* Trái: chấm nhấp nháy + thông báo xoay + nút chuyển */}
        <div className="flex items-center gap-1.5 min-w-0 flex-1">
          <span
            className={`w-2 h-2 rounded-full animate-pulse shrink-0 ${isPurchase ? 'bg-sky-400' : 'bg-green-500'}`}
            aria-hidden="true"
          />
          <span className="text-xs truncate" title={message} aria-live="polite">
            {message}
          </span>
          <span className="flex items-center gap-0.5 shrink-0">
            <button
              type="button"
              onClick={goPrev}
              aria-label="Thông báo trước"
              className="p-1 rounded hover:bg-slate-700 text-slate-300 hover:text-white transition-colors"
            >
              <FiChevronLeft className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={goNext}
              aria-label="Thông báo sau"
              className="p-1 rounded hover:bg-slate-700 text-slate-300 hover:text-white transition-colors"
            >
              <FiChevronRight className="w-3.5 h-3.5" />
            </button>
          </span>
        </div>

        {/* Phải: khối hỗ trợ — SĐT lấy từ cấu hình trang */}
        {phone && (
          <div
            className="hidden sm:flex items-center gap-1.5 shrink-0"
            title={`Hỗ trợ ${phone} · Shop chạy tự động 24/7`}
          >
            <FiPhone className="w-3 h-3 text-green-400" />
            <span className="text-[11px] text-slate-400">Hỗ trợ</span>
            <a
              href={telHref}
              className="text-xs font-medium text-slate-100 hover:text-green-400 transition-colors"
            >
              {phone}
            </a>
            <span className="hidden lg:inline text-[11px] text-slate-500">
              · Shop chạy tự động 24/7
            </span>
          </div>
        )}
      </div>
    </div>
  );
};

export default DepositTicker;
