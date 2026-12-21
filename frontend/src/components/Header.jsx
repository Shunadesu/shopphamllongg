import { Link, useNavigate, useLocation } from 'react-router-dom';
import { useState, useEffect, lazy, Suspense } from 'react';
import { useAuthStore } from '../store/authStore';
import { useCartStore } from '../store/cartStore';
import { useSettings } from '../hooks/useSettings';
import { useUserProfile } from '../hooks/useUserProfile';
import { useUserStore } from '../store/data/userStore';
import { useProtectedNavigate } from '../hooks/useProtectedNavigate';
import { getResponsiveImageUrl } from '../utils/api';
import '../styles/heroPhamLong.css';
// Drawers được lazy-load: chúng kéo theo framer-motion + react-hook-form
// (~230 KB) chỉ cần khi user thực sự mở, không nên nằm trong main bundle.
const AuthDrawer = lazy(() => import('./AuthDrawer'));
const CartDrawer = lazy(() => import('./CartDrawer'));
import LazyImage from './LazyImage';
import { FiShoppingCart, FiUser, FiLogOut, FiMenu, FiPlus, FiUserPlus } from 'react-icons/fi';

const Header = ({ onOpenAuth, onOpenCart, isAuthOpen, isCartOpen, onCloseAuth, onCloseCart, authInitialView = 'login' }) => {
  const navigate = useNavigate();
  const location = useLocation();
  const { isAuthenticated, user, logout } = useAuthStore();
  const cartCount = useCartStore((s) => s.cartCount);

  // Balance luôn đọc từ useUserStore (single source of truth, có TTL cache).
  // Không đọc từ authStore.user vì balance đó là snapshot từ lúc login và không được refresh.
  const { data: profile, refresh: refreshProfile } = useUserProfile({ enabled: isAuthenticated });
  const balance = typeof profile?.balance === 'number' ? profile.balance : user?.balance;
  const spinCount = typeof profile?.spins === 'number' ? profile.spins : user?.spins;
  const [showUserMenu, setShowUserMenu] = useState(false);
  const [showMobileMenu, setShowMobileMenu] = useState(false);

  // Fetch settings for logo
  const { data: settings } = useSettings();

  // Chặn điều hướng tới trang nạp tiền khi chưa đăng nhập:
  // chỉ mở drawer đăng nhập, KHÔNG đổi URL.
  const { guardClick } = useProtectedNavigate(onOpenAuth);
  const guardDepositClick = guardClick('/profile?view=deposit');

  // Bản dùng trong mobile menu: vừa đóng menu vừa chặn điều hướng.
  const handleMobileDepositClick = (event) => {
    setShowMobileMenu(false);
    guardDepositClick(event);
  };

  // Close menus on route change
  useEffect(() => {
    setShowUserMenu(false);
    setShowMobileMenu(false);
  }, [location.pathname]);

  const handleLogout = () => {
    logout();
    setShowUserMenu(false);
    navigate('/');
  };

  // Header luôn dùng palette tối của hero bên dưới, kể cả khi site ở theme sáng.
  // Không dùng backdrop-blur: blur trên header fixed làm main-thread tốn
  // rất nhiều mỗi frame (paintCompositeRender). Nền đặc + border là đủ.
  const getHeaderClasses = () => {
    return 'sticky top-0 z-40 pl-header border-b py-2';
  };

  // Text/icon color helpers for header - light on dark
  const iconColor = () => {
    return 'text-slate-300';
  };

  const hoverBg = () => {
    return 'hover:bg-white/5 hover:text-white';
  };

  const navLinkColor = (isActive) => {
    if (isActive) return 'text-[#d9f54a]';
    return 'text-slate-300 hover:text-white';
  };

  const mobileLinkColor = () => {
    return 'text-slate-300 hover:bg-white/5 hover:text-white';
  };

  return (
    <>
      <header className={getHeaderClasses()}>
        <div className="container-custom">
          <div className="flex items-center justify-between h-14">
            {/* Logo */}
            <Link to="/" className="flex items-center space-x-2" aria-label="Shop Pham Long - Trang chủ">
              {settings?.logo ? (
                <LazyImage
                  src={settings.logo}
                  alt="Shopphamlong"
                  className="h-12 w-auto object-contain"
                  width={160}
                  height={48}
                  eager
                  srcSet={getResponsiveImageUrl(settings.logo, [160, 320, 640])}
                  sizes="(max-width: 768px) 48px, 160px"
                />
              ) : (
                <div className="w-10 h-10 bg-gradient-to-br from-primary to-primary-dark rounded-lg flex items-center justify-center">
                  <span className="text-white font-bold text-xl">PLL</span>
                </div>
              )}
            </Link>

            {/* Desktop Navigation */}
            <nav className="hidden md:flex items-center space-x-1">
              <Link
                to="/"
                className={`px-3 py-2 rounded-lg text-sm font-medium transition-colors ${navLinkColor(location.pathname === '/')}`}
              >
                ShopGame
              </Link>
              
              <Link
                to="/profile?view=deposit"
                onClick={guardDepositClick}
                className={`px-3 py-2 rounded-lg text-sm font-medium transition-colors ${navLinkColor(location.pathname === '/profile' && location.search.includes('view=deposit'))}`}
              >
                Nạp ATM
              </Link>
              
              <Link
                to="/profile?view=card-deposit"
                className={`px-3 py-2 rounded-lg text-sm font-medium transition-colors ${navLinkColor(location.pathname === '/profile' && location.search.includes('view=card-deposit'))}`}
              >
                Nạp thẻ cào
              </Link>
              
              {/* Dropdown Hướng dẫn */}
              <div className="relative group">
                <button
                  aria-label="Hướng dẫn"
                  aria-haspopup="true"
                  aria-expanded="false"
                  className={`px-3 py-2 rounded-lg text-sm font-medium transition-colors ${iconColor()} flex items-center gap-1`}
                >
                  Hướng dẫn
                  <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                  </svg>
                </button>
                
                <div className="absolute left-0 top-full mt-1 w-56 bg-[#0b1220] border border-slate-700/70 rounded-lg shadow-xl opacity-0 invisible group-hover:opacity-100 group-hover:visible transition-all duration-200 z-50">
                  <Link
                    to="/guide"
                    className="block px-4 py-2.5 text-sm text-slate-300 hover:bg-white/5 hover:text-white transition-colors rounded-t-lg"
                  >
                    Hướng dẫn mua hàng
                  </Link>
                  <Link
                    to="/account-security"
                    className="block px-4 py-2.5 text-sm text-slate-300 hover:bg-white/5 hover:text-white transition-colors"
                  >
                    Bảo mật tài khoản
                  </Link>
                  <Link
                    to="/faq"
                    className="block px-4 py-2.5 text-sm text-slate-300 hover:bg-white/5 hover:text-white transition-colors rounded-b-lg"
                  >
                    Câu hỏi thường gặp
                  </Link>
                </div>
              </div>

              {/* Vòng quay - Text Link */}
              <Link
                to="/spin"
                className={`px-3 py-2 rounded-lg text-sm font-medium transition-colors ${navLinkColor(location.pathname === '/spin' || location.pathname.startsWith('/spin'))}`}
              >
                Vòng quay
              </Link>
            </nav>

            {/* Right Actions */}
            <div className="flex items-center space-x-2">
              {/* Balance Display - Only for authenticated users */}
              {isAuthenticated && (
                <div className="hidden sm:flex items-center bg-white/5 rounded-lg px-3 py-1.5 border border-white/10">
                  <div className="flex flex-col items-end mr-2">
                    <span className="text-[10px] text-slate-400 leading-tight">Số dư</span>
                    <span className="text-xs font-bold text-primary-light leading-tight">
                      {(balance ?? 0).toLocaleString('vi-VN')}đ
                    </span>
                  </div>
                  <Link
                    to="/profile?view=deposit"
                    onClick={guardDepositClick}
                    className="p-1.5 bg-primary hover:bg-primary-dark text-white rounded-md transition-colors"
                    title="Nạp tiền"
                  >
                    <FiPlus className="w-4 h-4" />
                  </Link>
                </div>
              )}

              {/* Spin Count Badge - Only show if user has spins */}
              {isAuthenticated && (spinCount || 0) > 0 && (
                <div className="hidden sm:flex items-center bg-red-500/15 rounded-lg px-3 py-1.5 border border-red-500/30">
                  <span className="text-xs text-red-300 font-semibold">
                    {spinCount} lượt quay
                  </span>
                </div>
              )}

              {/* Cart - Always visible */}
              <button
                onClick={onOpenCart}
                aria-label="Giỏ hàng"
                className={`relative p-2 rounded-lg transition-colors ${hoverBg()}`}
              >
                <FiShoppingCart className={`w-5 h-5 sm:w-6 sm:h-6 ${iconColor()}`} />
                {cartCount > 0 && (
                  <span className="absolute -top-1 -right-1 w-5 h-5 bg-primary text-white text-xs rounded-full flex items-center justify-center">
                    {cartCount}
                  </span>
                )}
              </button>

              {/* User Menu */}
              {isAuthenticated ? (
                <div className="relative">
                  <button
                    onClick={() => setShowUserMenu(!showUserMenu)}
                    className={`flex items-center space-x-2 p-2 rounded-lg transition-colors ${hoverBg()}`}
                  >
                    <FiUser className={`w-5 h-5 sm:w-6 sm:h-6 ${iconColor()}`} />
                    <span className={`hidden sm:block text-sm ${iconColor()}`}>
                      {user?.fullName}
                    </span>
                  </button>

                  {showUserMenu && (
                    <>
                      <div
                        className="fixed inset-0 z-10"
                        onClick={() => setShowUserMenu(false)}
                      ></div>
                      <div className="absolute right-0 top-full mt-2 w-48 bg-[#0b1220] border border-slate-700/70 rounded-lg shadow-xl z-20">
                        <Link
                          to="/profile"
                          className="block px-4 py-3 text-slate-300 hover:bg-white/5 hover:text-white transition-colors"
                          onClick={() => setShowUserMenu(false)}
                        >
                          Tài khoản
                        </Link>
                        <Link
                          to="/spin"
                          className="block px-4 py-3 text-slate-300 hover:bg-white/5 hover:text-white transition-colors flex items-center justify-between"
                          onClick={() => setShowUserMenu(false)}
                        >
                          <span className="flex items-center gap-2">
                            {/* <GiSpinningBlades /> */}
                            Vòng quay
                          </span>
                          {(spinCount || 0) > 0 && (
                            <span className="px-2 py-0.5 bg-red-500 text-white text-xs rounded-full">
                              {spinCount}
                            </span>
                          )}
                        </Link>
                        <Link
                          to="/profile?view=orders"
                          className="block px-4 py-3 text-slate-300 hover:bg-white/5 hover:text-white transition-colors"
                          onClick={() => setShowUserMenu(false)}
                        >
                          Đơn hàng
                        </Link>
                        <button
                          onClick={handleLogout}
                          className="w-full text-left px-4 py-3 text-red-400 hover:bg-white/5 transition-colors flex items-center space-x-2"
                        >
                          <FiLogOut />
                          <span>Đăng xuất</span>
                        </button>
                      </div>
                    </>
                  )}
                </div>
              ) : (
                /* Login/Register Buttons - Open Drawer */
                <div className="flex items-center space-x-2">
                  <button
                    onClick={() => onOpenAuth('login')}
                    className="hidden sm:block px-3 py-2 rounded-lg text-sm font-medium transition-colors bg-white/10 text-slate-100 hover:bg-white/15"
                  >
                    Đăng nhập
                  </button>
                  <button
                    onClick={() => onOpenAuth('register')}
                    aria-label="Đăng ký"
                    className="px-3 py-2 rounded-lg text-sm font-medium bg-[#d9f54a] text-[#0b1108] hover:bg-[#c8e83f] transition-colors flex items-center gap-2"
                  >
                    <FiUserPlus className="w-4 h-4 sm:w-5 sm:h-5" />
                    <span className="hidden sm:inline">Đăng ký</span>
                  </button>
                </div>
              )}

              {/* Mobile Menu Toggle */}
              <button
                onClick={() => setShowMobileMenu(!showMobileMenu)}
                aria-label={showMobileMenu ? 'Đóng menu' : 'Mở menu'}
                aria-expanded={showMobileMenu}
                aria-controls="mobile-menu"
                className={`md:hidden p-2 rounded-lg transition-colors ${hoverBg()}`}
              >
                <FiMenu className={`w-5 h-5 ${iconColor()}`} />
              </button>
            </div>
          </div>

          {/* Mobile Menu */}
          {showMobileMenu && (
            <div id="mobile-menu" className="md:hidden py-4 border-t border-slate-800/70 bg-[#070b12]">
              {/* Balance Display - Mobile */}
              {isAuthenticated && (
                <div className="px-4 mb-4">
                  <div className="flex items-center justify-between bg-white/5 rounded-lg px-4 py-3 border border-white/10">
                    <div>
                      <span className="text-xs text-slate-400 block">Số dư hiện tại</span>
                      <span className="text-lg font-bold text-primary-light">
                        {(balance ?? 0).toLocaleString('vi-VN')}đ
                      </span>
                    </div>
                    <Link
                      to="/profile?view=deposit"
                      onClick={handleMobileDepositClick}
                      className="flex items-center gap-2 px-4 py-2 bg-primary hover:bg-primary-dark text-white rounded-lg transition-colors font-medium"
                    >
                      <FiPlus className="w-4 h-4" />
                      <span>Nạp tiền</span>
                    </Link>
                  </div>
                </div>
              )}

              <nav className="flex flex-col space-y-2">
                <Link
                  to="/"
                  className={`px-4 py-2 rounded-lg transition-colors ${mobileLinkColor()}`}
                  onClick={() => setShowMobileMenu(false)}
                >
                  ShopGame
                </Link>

                <Link
                  to="/profile?view=deposit"
                  className={`px-4 py-2 rounded-lg transition-colors ${mobileLinkColor()}`}
                  onClick={handleMobileDepositClick}
                >
                  Nạp ATM
                </Link>

                <Link
                  to="/profile?view=card-deposit"
                  className={`px-4 py-2 rounded-lg transition-colors ${mobileLinkColor()}`}
                  onClick={() => setShowMobileMenu(false)}
                >
                  Nạp thẻ cào
                </Link>

                {/* Hướng dẫn Section - Mobile */}
                <div className="px-4 py-2">
                  <p className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-2">
                    Hướng dẫn
                  </p>
                  <div className="flex flex-col space-y-2 pl-2">
                    <Link
                      to="/guide"
                      className={`px-3 py-2 rounded-lg transition-colors ${mobileLinkColor()}`}
                      onClick={() => setShowMobileMenu(false)}
                    >
                      Hướng dẫn mua hàng
                    </Link>
                    <Link
                      to="/account-security"
                      className={`px-3 py-2 rounded-lg transition-colors ${mobileLinkColor()}`}
                      onClick={() => setShowMobileMenu(false)}
                    >
                      Bảo mật tài khoản
                    </Link>
                    <Link
                      to="/faq"
                      className={`px-3 py-2 rounded-lg transition-colors ${mobileLinkColor()}`}
                      onClick={() => setShowMobileMenu(false)}
                    >
                      Câu hỏi thường gặp
                    </Link>
                  </div>
                </div>

                <Link
                  to="/spin"
                  className={`px-4 py-2 rounded-lg transition-colors ${mobileLinkColor()}`}
                  onClick={() => setShowMobileMenu(false)}
                >
                  Vòng quay may mắn
                </Link>
              </nav>
            </div>
          )}
        </div>
      </header>

      {/* Drawers */}
      <Suspense fallback={null}>
        <AuthDrawer isOpen={isAuthOpen} onClose={onCloseAuth} initialView={authInitialView} />
        <CartDrawer isOpen={isCartOpen} onClose={onCloseCart} onOpenAuth={onOpenAuth} />
      </Suspense>
    </>
  );
};

export default Header;
