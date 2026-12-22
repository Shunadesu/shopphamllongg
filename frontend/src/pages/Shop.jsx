import { useState, useEffect } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import toast from 'react-hot-toast';
import { useAuthStore } from '../store/authStore';
import { useCategories, useAccountList, useUserProfile } from '../hooks';
import { useUserStore } from '../store/data/userStore';
import { useOrderStore } from '../store/data/orderStore';
import { AccountCardSkeleton } from '../components/SkeletonLoader';
import { FiArrowLeft, FiChevronRight, FiHome, FiSearch, FiZap, FiSliders, FiTag, FiX } from 'react-icons/fi';
import BuyNowModal from '../components/BuyNowModal';
import api from '../utils/api';
import { getResponsiveImageUrl } from '../utils/api';
import LazyImage from '../components/LazyImage';

// Khoảng giá mẫu theo trang tham khảo. Dùng upper - 1 để biên không bị chồng
// khi server lọc bằng $lte.
const PRICE_RANGES = {
  all: { label: 'Tất cả giá', minPrice: '', maxPrice: '' },
  under_50k: { label: 'Dưới 50K', minPrice: '', maxPrice: 49999 },
  '50k_200k': { label: '50K - 200K', minPrice: 50000, maxPrice: 199999 },
  '200k_500k': { label: '200K - 500K', minPrice: 200000, maxPrice: 499999 },
  '500k_1m': { label: '500K - 1 Triệu', minPrice: 500000, maxPrice: 999999 },
  '1m_5m': { label: '1 Triệu - 5 Triệu', minPrice: 1000000, maxPrice: 4999999 },
  over_5m: { label: 'Trên 5 Triệu', minPrice: 5000000, maxPrice: '' },
};

const SORT_OPTIONS = [
  { value: 'price_asc', label: 'Giá thấp đến cao' },
  { value: 'price_desc', label: 'Giá cao đến thấp' },
  { value: '', label: 'Mới nhất' },
];

// Account Card Component (từ Home.jsx)
const AccountCard = ({ account, onBuyNow }) => {
  const category = account.category;

  return (
    <div className="account-card flex flex-col">
      <Link to={`/account/${account._id}`} className="block">
        <div className="relative">
          <LazyImage
            src={account.images?.[0]}
            alt={account.title}
            className="w-full h-40 sm:h-48 object-cover rounded-lg mb-3"
            skeletonClassName="rounded-lg"
            srcSet={getResponsiveImageUrl(account.images?.[0], [320, 640, 960])}
            sizes="(max-width: 640px) 50vw, (max-width: 1024px) 33vw, 320px"
          />
          {/* Sold Badge */}
          {account.status === 'sold' && (
            <div className="absolute inset-0 bg-slate-900/80 dark:bg-dark/80 rounded-lg flex items-center justify-center">
              <span className="text-red-400 font-bold text-xl">ĐÃ BÁN</span>
            </div>
          )}
        </div>
        <h3 className="text-slate-900 dark:text-white font-semibold mb-2 line-clamp-2 min-h-[2.5rem] text-sm sm:text-base">
          {account.title}
        </h3>
      </Link>

      {/* Category Badge */}
      {category && (
        <div className="flex items-center gap-1 mb-2">
          <FiTag className="w-3 h-3 text-primary" />
          <span className="text-xs text-slate-600 dark:text-slate-300">{category.name}</span>
        </div>
      )}

      {/* Team Value & BP */}
      <div className="flex flex-wrap gap-2 mb-2">
        {account.teamValue && (
          <span className="text-xs bg-slate-200 dark:bg-slate-700/70 text-slate-700 dark:text-slate-300 px-2 py-0.5 rounded">
            Đội hình: {account.teamValue}
          </span>
        )}
        {account.bp && (
          <span className="text-xs bg-slate-200 dark:bg-slate-700/70 text-slate-700 dark:text-slate-300 px-2 py-0.5 rounded">
            BP: {account.bp}
          </span>
        )}
      </div>

      {/* Rank */}
      {account.rank && (
        <span className="inline-block bg-primary/20 text-primary px-2 py-0.5 rounded text-xs mb-2 w-fit">
          {account.rank}
        </span>
      )}

      <div className="mt-auto space-y-2">
        {/* Price */}
        <div className="flex flex-col gap-0.5 min-h-[1rem]">
          {account.originalPrice && account.originalPrice > account.price && (
            <span className="text-slate-500 text-xs line-through">
              {account.originalPrice.toLocaleString('vi-VN')}đ
            </span>
          )}
          <span className="text-primary font-bold text-lg">
            {account.price.toLocaleString('vi-VN')}đ
          </span>
        </div>

        {/* Nút Mua ngay */}
        <button
          onClick={(e) => onBuyNow(e, account)}
          disabled={account.status === 'sold'}
          className="w-full btn-primary flex items-center justify-center gap-1 py-2 text-xs sm:text-sm disabled:opacity-50"
        >
          <FiZap className="w-3 h-3 sm:w-4 sm:h-4" />
          <span>Mua ngay</span>
        </button>
      </div>
    </div>
  );
};

const Shop = () => {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { isAuthenticated } = useAuthStore();
  const { data: userData } = useUserProfile();

  // Get category and subcategory from URL query params
  const categoryFromUrl = searchParams.get('category');
  const subcategoryFromUrl = searchParams.get('subcategory');

  // State
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [priceRange, setPriceRange] = useState('all');
  const [sortBy, setSortBy] = useState('price_asc');
  const [selectedCategoryId, setSelectedCategoryId] = useState('all');
  const [selectedSubcategoryId, setSelectedSubcategoryId] = useState(null);
  const [page, setPage] = useState(1);
  const [showBuyNowModal, setShowBuyNowModal] = useState(false);
  const [selectedAccount, setSelectedAccount] = useState(null);
  const [buyingNow, setBuyingNow] = useState(false);

  // Fetch parent categories
  const { data: categories } = useCategories();
  const selectedCategory = categories?.find(c => c._id === selectedCategoryId);

  // Debounce ô tìm mã/tên trước khi gọi API
  useEffect(() => {
    const timer = setTimeout(() => setSearch(searchInput.trim()), 300);
    return () => clearTimeout(timer);
  }, [searchInput]);

  // Set selected category/subcategory from URL when categories are loaded
  useEffect(() => {
    if (categories) {
      if (subcategoryFromUrl) {
        for (const cat of categories) {
          if (cat.subcategories?.some(s => s._id === subcategoryFromUrl)) {
            setSelectedCategoryId(cat._id);
            setSelectedSubcategoryId(subcategoryFromUrl);
            return;
          }
        }
      } else if (categoryFromUrl) {
        const category = categories.find(c => c._id === categoryFromUrl);
        if (category) {
          setSelectedCategoryId(category._id);
          setSelectedSubcategoryId(null);
        }
      } else {
        setSelectedCategoryId('all');
        setSelectedSubcategoryId(null);
      }
    }
  }, [categoryFromUrl, subcategoryFromUrl, categories]);

  const { minPrice, maxPrice } = PRICE_RANGES[priceRange] || PRICE_RANGES.all;

  // Fetch accounts với filters (server đã mở rộng danh mục cha → con và sắp xếp)
  const { accounts, loading: isLoading, pagination } = useAccountList({
    search,
    minPrice,
    maxPrice,
    sortBy,
    page,
    limit: 12,
    ...(selectedSubcategoryId ? { subcategory: selectedSubcategoryId } : {}),
    ...(selectedCategoryId !== 'all' && !selectedSubcategoryId ? { category: selectedCategoryId } : {}),
  });

  const handleBuyNow = async (e, account) => {
    e.preventDefault();
    e.stopPropagation();

    if (!isAuthenticated) {
      window.dispatchEvent(new CustomEvent('openAuthDrawer', { detail: { view: 'login' } }));
      sessionStorage.setItem('buyNowAccount', JSON.stringify(account));
      return;
    }

    setSelectedAccount(account);
    setShowBuyNowModal(true);
  };

  const handleConfirmBuyNow = async () => {
    if (!selectedAccount) return;

    setBuyingNow(true);
    try {
      const response = await api.post('/orders/buy-now', {
        accountId: selectedAccount._id
      });

      toast.success('Mua hàng thành công!');

      // Update balance in store
      if (response.data.newBalance !== undefined) {
        useAuthStore.getState().updateBalance(response.data.newBalance);
      }

      // Force refresh profile
      await useUserStore.getState().fetchProfile(true);

      // Invalidate orders cache
      useOrderStore.getState().invalidateOrders();

      setShowBuyNowModal(false);
      navigate(`/orders/${response.data.order._id}`);
    } catch (error) {
      const message = error.response?.data?.message || 'Không thể mua hàng';

      // Check if error is due to insufficient balance
      if (error.response?.status === 400 && message.includes('not enough balance')) {
        toast.error(message);
        setShowBuyNowModal(false);
        navigate('/profile?view=deposit');
      } else {
        toast.error(message);
      }
    } finally {
      setBuyingNow(false);
    }
  };

  // Reset page khi filter thay đổi
  useEffect(() => {
    setPage(1);
  }, [search, priceRange, sortBy, selectedCategoryId, selectedSubcategoryId]);

  const handleResetFilters = () => {
    setSearchInput('');
    setSearch('');
    setPriceRange('all');
    setSortBy('price_asc');
    setSelectedCategoryId('all');
    setSelectedSubcategoryId(null);
    setPage(1);
    setSearchParams({});
  };

  const handleAllCategories = () => {
    setSelectedCategoryId('all');
    setSelectedSubcategoryId(null);
    navigate('/shop', { replace: true });
  };

  const handleCategoryClick = (cat) => {
    setSelectedCategoryId(cat._id);
    setSelectedSubcategoryId(null);
    navigate(`/shop?category=${cat._id}`, { replace: true });
  };

  // Get page title
  const getPageTitle = () => {
    if (selectedSubcategoryId) {
      const subcategory = selectedCategory?.subcategories?.find(s => s._id === selectedSubcategoryId);
      return subcategory?.name || 'Tài khoản';
    }
    if (selectedCategoryId === 'all') return 'Cửa hàng tài khoản';
    return selectedCategory?.name || 'Tài khoản';
  };

  const hasActiveFilters =
    Boolean(searchInput) || priceRange !== 'all' || sortBy !== 'price_asc' ||
    selectedCategoryId !== 'all' || Boolean(selectedSubcategoryId);
  const tabClass = (active) =>
    `px-4 py-2.5 whitespace-nowrap text-sm font-medium border-b-2 transition-colors ${
      active
        ? 'border-primary text-primary'
        : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-primary'
    }`;

  return (
    <div className="min-h-screen pb-6">
      {/* SEO — App.jsx <SEOHead /> reads settings from useSettingsStore,
          so admin SEO flows through automatically. No hardcoded
          title/description/keywords here on purpose. */}
      {/* Breadcrumb + Quay về trang chủ */}
      <div className="container-custom mb-4 flex items-center justify-between gap-3 flex-wrap">
        <nav aria-label="Breadcrumb" className="flex items-center gap-2 text-sm min-w-0">
          <Link to="/" className="inline-flex items-center gap-1.5 text-slate-500 dark:text-slate-400 hover:text-primary transition-colors shrink-0">
            <FiHome className="w-4 h-4" />
            <span>Trang chủ</span>
          </Link>

          <FiChevronRight className="w-4 h-4 text-slate-400 shrink-0" />

          <button
            onClick={handleAllCategories}
            className={`inline-flex items-center gap-1 transition-colors ${
              selectedCategoryId === 'all' && !selectedSubcategoryId
                ? 'text-primary font-medium'
                : 'text-slate-500 dark:text-slate-400 hover:text-primary'
            }`}
          >
            Cửa hàng
          </button>

          {selectedCategory && selectedCategoryId !== 'all' && (
            <>
              <FiChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
              <button
                onClick={() => {
                  setSelectedSubcategoryId(null);
                  navigate(`/shop?category=${selectedCategoryId}`);
                }}
                className={`truncate hover:text-primary transition-colors ${
                  selectedSubcategoryId ? 'text-slate-500 dark:text-slate-400' : 'text-primary font-medium'
                }`}
              >
                {selectedCategory.name}
              </button>
            </>
          )}

          {selectedSubcategoryId && (
            <>
              <FiChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
              <span className="text-primary font-medium truncate">
                {selectedCategory?.subcategories?.find(s => s._id === selectedSubcategoryId)?.name}
              </span>
            </>
          )}
        </nav>

        <Link
          to="/"
          className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-600 dark:text-slate-300 hover:text-primary transition-colors shrink-0"
        >
          <FiArrowLeft className="w-4 h-4" />
          <span>Quay về trang chủ</span>
        </Link>
      </div>

      {/* Page Title */}
      <div className="container-custom mb-4">
        <h1 className="text-3xl font-bold text-slate-900 dark:text-white">
          {getPageTitle()}
        </h1>
        <p className="text-slate-600 dark:text-slate-400 mt-1">
          {(pagination?.total ?? accounts.length).toLocaleString('vi-VN')} tài khoản được tìm thấy
        </p>
      </div>

      {/* Filter Bar - giống shopfifavn.com: công cụ nhỏ + tab danh mục cha */}
      <div className="container-custom mb-5">
        <div className="flex flex-wrap items-center justify-end gap-2 mb-3">
          {/* Ô nhỏ tìm mã / tên acc */}
          <div className="relative w-full sm:w-52">
            <FiSearch className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
            <input
              type="text"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              maxLength={50}
              placeholder="Tìm mã hoặc tên acc..."
              aria-label="Tìm mã hoặc tên tài khoản"
              className="input-field pl-9 pr-8 py-2 text-sm"
            />
            {searchInput && (
              <button
                type="button"
                onClick={() => setSearchInput('')}
                aria-label="Xóa tìm kiếm"
                className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
              >
                <FiX className="w-4 h-4" />
              </button>
            )}
          </div>

          {/* Sắp xếp giá */}
          <div className="relative">
            <FiSliders className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400 pointer-events-none" />
            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value)}
              aria-label="Sắp xếp theo"
              className="input-field pl-9 pr-8 py-2 text-sm cursor-pointer appearance-none"
            >
              {SORT_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>{opt.label}</option>
              ))}
            </select>
          </div>

          {/* Khoảng giá */}
          <div className="relative">
            <FiTag className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400 pointer-events-none" />
            <select
              value={priceRange}
              onChange={(e) => setPriceRange(e.target.value)}
              aria-label="Lọc theo khoảng giá"
              className="input-field pl-9 pr-8 py-2 text-sm cursor-pointer appearance-none"
            >
              {Object.entries(PRICE_RANGES).map(([key, range]) => (
                <option key={key} value={key}>{range.label}</option>
              ))}
            </select>
          </div>

          {hasActiveFilters && (
            <button
              type="button"
              onClick={handleResetFilters}
              className="btn-secondary text-sm py-2"
            >
              Đặt lại
            </button>
          )}
        </div>

        {/* Tab danh mục cha */}
        <div className="flex items-center gap-1 overflow-x-auto scrollbar-hide border-b border-slate-200 dark:border-slate-700">
          <button
            onClick={handleAllCategories}
            className={tabClass(selectedCategoryId === 'all')}
          >
            Tất cả
          </button>
          {categories?.map((cat) => (
            <button
              key={cat._id}
              onClick={() => handleCategoryClick(cat)}
              className={tabClass(selectedCategoryId === cat._id)}
            >
              {cat.name}
            </button>
          ))}
        </div>
      </div>

      {/* Main Content - lưới phẳng duy nhất */}
      <div className="container-custom">
        {isLoading ? (
          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4">
            {Array.from({ length: 8 }).map((_, i) => (
              <AccountCardSkeleton key={i} />
            ))}
          </div>
        ) : accounts.length === 0 ? (
          <div className="text-center py-20">
            <p className="text-slate-500 dark:text-slate-400 text-lg mb-4">Không tìm thấy tài khoản nào</p>
            <button onClick={handleResetFilters} className="btn-secondary">
              Xóa bộ lọc
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4">
            {accounts.map((account) => (
              <AccountCard
                key={account._id}
                account={account}
                onBuyNow={handleBuyNow}
              />
            ))}
          </div>
        )}

        {/* Pagination */}
        {pagination && pagination.pages > 1 && (
          <div className="flex items-center justify-center space-x-2 mt-8">
            <button
              onClick={() => setPage(page - 1)}
              disabled={page === 1}
              className="btn-secondary disabled:opacity-50 disabled:cursor-not-allowed"
            >
              Trước
            </button>
            <span className="text-slate-600 dark:text-slate-300 px-4">
              Trang {page} / {pagination.pages}
            </span>
            <button
              onClick={() => setPage(page + 1)}
              disabled={page === pagination.pages}
              className="btn-secondary disabled:opacity-50 disabled:cursor-not-allowed"
            >
              Sau
            </button>
          </div>
        )}
      </div>

      {/* Buy Now Modal */}
      <BuyNowModal
        isOpen={showBuyNowModal}
        onClose={() => setShowBuyNowModal(false)}
        account={selectedAccount}
        onConfirm={handleConfirmBuyNow}
        loading={buyingNow}
        userBalance={userData?.balance}
      />
    </div>
  );
};

export default Shop;
