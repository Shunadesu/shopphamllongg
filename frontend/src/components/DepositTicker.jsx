import { useState, useEffect } from 'react';
import { FiPhone, FiChevronLeft, FiChevronRight } from 'react-icons/fi';
import { useSettings } from '../hooks/useSettings';

/**
 * Dải thông báo "nạp tiền thành công" nằm trên Header, trôi lên theo trang khi cuộn.
 *
 * Dữ liệu là mock tĩnh (không gọi API) — chỉ để hiển thị cho sinh động.
 * Mỗi thông báo tự xoay sau ~4 giây, hoặc chuyển tay bằng nút ‹ ›.
 */
const MOCK_DEPOSITS = [
  { name: 'hoan***01', amount: 200000 },
  { name: 'minh***88', amount: 500000 },
  { name: 'linh***22', amount: 100000 },
  { name: 'tuan***17', amount: 1000000 },
  { name: 'phuc***09', amount: 300000 },
  { name: 'anh***54', amount: 50000 },
  { name: 'ngoc***76', amount: 2000000 },
  { name: 'dung***33', amount: 150000 },
];

const ROTATE_INTERVAL_MS = 4000;

const formatCurrency = (amount) =>
  new Intl.NumberFormat('vi-VN').format(Number(amount) || 0) + 'đ';

const DepositTicker = () => {
  const { data: settings } = useSettings();
  const [index, setIndex] = useState(0);
  const total = MOCK_DEPOSITS.length;

  useEffect(() => {
    if (total <= 1) return;
    const timer = setInterval(() => {
      setIndex((i) => (i + 1) % total);
    }, ROTATE_INTERVAL_MS);
    return () => clearInterval(timer);
  }, [total, index]);

  const current = MOCK_DEPOSITS[index];
  const message = `${current.name} đã nạp ${formatCurrency(current.amount)} thành công`;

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
          <span className="w-2 h-2 rounded-full bg-green-500 animate-pulse shrink-0" aria-hidden="true" />
          <span className="text-xs truncate" aria-live="polite">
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
