import { useEffect, useState } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import {
  FiCheck,
  FiClock,
  FiCreditCard,
  FiKey,
  FiMenu,
  FiPhone,
  FiShield,
  FiShoppingBag,
  FiTrendingUp,
  FiUser,
  FiX,
} from 'react-icons/fi';
import { GiSpinningBlades } from 'react-icons/gi';

const MENU_GROUPS = [
  { key: 'account', label: 'Tài khoản & Đơn hàng' },
  { key: 'spin', label: 'Vòng quay' },
  { key: 'deposit', label: 'Nạp tiền & Giao dịch' },
];

const MENU_ITEMS = [
  {
    key: 'profile',
    label: 'Trang tài khoản',
    path: '/profile',
    icon: FiUser,
    group: 'account',
  },
  {
    key: 'orders',
    label: 'Đơn hàng',
    path: '/profile?view=orders',
    icon: FiShoppingBag,
    group: 'account',
  },
  {
    key: 'purchased',
    label: 'Tài khoản đã mua',
    path: '/profile?view=purchased-accounts',
    icon: FiKey,
    group: 'account',
  },
  {
    key: 'credential-logs',
    label: 'Lịch sử xem tài khoản',
    path: '/profile?view=credential-logs',
    icon: FiShield,
    group: 'account',
  },
  {
    key: 'policies',
    label: 'Dashboard',
    path: '/profile?view=policies',
    icon: FiTrendingUp,
    group: 'account',
  },
  {
    key: 'spin',
    label: 'Vòng quay may mắn',
    path: '/spin',
    icon: GiSpinningBlades,
    highlight: true,
    group: 'spin',
  },
  {
    key: 'spin-history',
    label: 'Lịch sử vòng quay',
    path: '/spin/history',
    icon: FiClock,
    group: 'spin',
  },
  {
    key: 'deposits',
    label: 'Lịch sử giao dịch',
    path: '/profile?view=deposits',
    icon: FiClock,
    group: 'deposit',
  },
  {
    key: 'deposit-bank',
    label: 'Nạp bằng ngân hàng',
    path: '/profile?view=deposit',
    icon: FiCreditCard,
    highlight: true,
    group: 'deposit',
  },
  {
    key: 'deposit-card',
    label: 'Nạp bằng thẻ cào',
    path: '/profile?view=card-deposit',
    icon: FiPhone,
    highlight: true,
    group: 'deposit',
  },
];

export default function AccountSidebar() {
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const viewParam = searchParams.get('view');
  const [menuOpen, setMenuOpen] = useState(false);

  const isOnProfile = location.pathname === '/profile';
  const isOnSpin = location.pathname === '/spin';
  const isOnSpinHistory = location.pathname === '/spin/history';
  const isDepositView = isOnProfile && viewParam === 'deposit';
  const isCardDepositView = isOnProfile && viewParam === 'card-deposit';
  const isOrdersView = isOnProfile && viewParam === 'orders';
  const isOrderDetailView = isOnProfile && viewParam === 'order-detail';
  const isPurchasedView = isOnProfile && viewParam === 'purchased-accounts';
  const isCredentialLogsView = isOnProfile && viewParam === 'credential-logs';
  const isDepositsView = isOnProfile && viewParam === 'deposits';

  const isActive = (item) => {
    if (item.disabled) return false;
    if (item.key === 'profile') {
      return isOnProfile && !viewParam;
    }
    if (item.key === 'spin') {
      return isOnSpin;
    }
    if (item.key === 'spin-history') {
      return isOnSpinHistory;
    }
    if (item.key === 'deposit-bank') {
      return isDepositView;
    }
    if (item.key === 'deposit-card') {
      return isCardDepositView;
    }
    if (item.key === 'orders' || item.key === 'order-detail') {
      return isOrdersView || isOrderDetailView;
    }
    if (item.key === 'purchased') {
      return isPurchasedView;
    }
    if (item.key === 'credential-logs') {
      return isCredentialLogsView;
    }
    if (item.key === 'deposits') {
      return isDepositsView;
    }
    return false;
  };

  // Đóng menu khi chuyển trang / đổi view, và khoá cuộn nền + đóng bằng Escape khi mở.
  useEffect(() => {
    setMenuOpen(false);
  }, [location.pathname, viewParam]);

  useEffect(() => {
    if (!menuOpen) return;
    const onKeyDown = (e) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [menuOpen]);

  const activeItem = MENU_ITEMS.find((item) => isActive(item)) || MENU_ITEMS[0];
  const ActiveIcon = activeItem.icon;

  const renderItem = (item, variant) => {
    const Icon = item.icon;
    const active = isActive(item);
    const isSheet = variant === 'sheet';
    const baseClass = isSheet
      ? 'flex items-center gap-3 px-3 py-3 rounded-xl text-sm font-medium min-h-[46px] w-full text-left'
      : 'flex items-center gap-3 px-3 py-2.5 rounded-lg transition-all text-sm font-medium';

    if (item.disabled) {
      return (
        <div
          key={item.key}
          className={`${baseClass} text-slate-400 dark:text-slate-600 cursor-not-allowed opacity-60`}
          title="Tính năng đang phát triển"
        >
          <Icon className="w-4 h-4 shrink-0" />
          <span className="flex-1">{item.label}</span>
          {!isSheet && item.badge && (
            <span className="text-[10px] bg-slate-200 dark:bg-slate-700 text-slate-500 dark:text-slate-400 px-1.5 py-0.5 rounded">
              {item.badge}
            </span>
          )}
        </div>
      );
    }

    const stateClass = isSheet
      ? active
        ? 'bg-primary/10 text-primary border border-primary/25'
        : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
      : active
        ? item.highlight
          ? 'bg-primary text-white shadow-lg shadow-primary/20'
          : 'bg-primary/10 text-primary border border-primary/20'
        : item.highlight
          ? 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 border border-dashed border-primary/40'
          : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800';

    return (
      <Link
        key={item.key}
        to={item.path}
        onClick={() => setMenuOpen(false)}
        className={`${baseClass} ${stateClass}`}
      >
        <Icon
          className={`w-4 h-4 shrink-0 ${
            isSheet && item.highlight && !active ? 'text-primary' : ''
          }`}
        />
        <span className="flex-1">{item.label}</span>
        {isSheet ? (
          active && <FiCheck className="w-4 h-4 shrink-0" />
        ) : (
          active && !item.highlight && <span className="w-1.5 h-1.5 bg-primary rounded-full" />
        )}
      </Link>
    );
  };

  return (
    <aside className="lg:sticky lg:top-20 lg:self-start">
      {/* Desktop: vertical sidebar */}
      <nav className="hidden lg:flex flex-col gap-1 card p-3" aria-label="Khu vực tài khoản">
        <h3 className="text-xs font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider px-3 py-2">
          Khu vực tài khoản
        </h3>
        {MENU_ITEMS.map((item) => renderItem(item, 'desktop'))}
      </nav>

      {/* Mobile: thanh gọn dính đầu trang + bảng chọn theo nhóm */}
      <div className="lg:hidden sticky top-14 z-30 -mx-4 px-4 sm:-mx-6 sm:px-6 pt-2 pb-2 bg-white/95 dark:bg-dark/95 backdrop-blur">
        <button
          type="button"
          onClick={() => setMenuOpen(true)}
          aria-expanded={menuOpen}
          aria-label="Mở menu khu vực tài khoản"
          className="w-full flex items-center gap-3 px-4 py-3 rounded-xl bg-white dark:bg-dark-light border border-slate-200 dark:border-slate-800 shadow-sm text-left"
        >
          <ActiveIcon className="w-5 h-5 text-primary shrink-0" />
          <span className="flex-1 min-w-0">
            <span className="block text-[10px] font-semibold uppercase tracking-wider text-slate-400">
              Khu vực tài khoản
            </span>
            <span className="block text-sm font-semibold text-slate-900 dark:text-white truncate">
              {activeItem.label}
            </span>
          </span>
          <span className="flex items-center gap-1 text-xs font-semibold text-primary shrink-0">
            Menu <FiMenu className="w-4 h-4" />
          </span>
        </button>
      </div>

      {menuOpen && (
        <div
          className="lg:hidden fixed inset-0 z-50 flex items-end"
          role="dialog"
          aria-modal="true"
          aria-label="Menu khu vực tài khoản"
        >
          <div className="absolute inset-0 bg-black/60" onClick={() => setMenuOpen(false)} />
          <div className="relative w-full max-h-[82vh] overflow-y-auto rounded-t-2xl bg-white dark:bg-dark-light p-4 pb-6 shadow-2xl">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                Khu vực tài khoản
              </h3>
              <button
                type="button"
                onClick={() => setMenuOpen(false)}
                aria-label="Đóng menu"
                className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <FiX className="w-5 h-5" />
              </button>
            </div>

            {MENU_GROUPS.map((group) => (
              <div key={group.key} className="mb-4 last:mb-0">
                <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400 px-3 mb-1.5">
                  {group.label}
                </p>
                <div className="space-y-1">
                  {MENU_ITEMS.filter((item) => item.group === group.key).map((item) =>
                    renderItem(item, 'sheet')
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </aside>
  );
}
