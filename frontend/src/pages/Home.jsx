import { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useSliders, useCategories, useAccountList, useHasSubcategories, useUserProfile } from '../hooks';
import { FiChevronRight, FiChevronLeft, FiSearch, FiX } from 'react-icons/fi';
import AccountCard from '../components/AccountCard';
import { AccountCardSkeleton } from '../components/SkeletonLoader';
import BuyNowModal from '../components/BuyNowModal';
import { useAuthStore } from '../store/authStore';
import { useUserStore } from '../store/data/userStore';
import { useOrderStore } from '../store/data/orderStore';
import { useAccountListStore } from '../store/data/accountListStore';
import { useAccountCountsStore } from '../store/data/accountCountsStore';
import api from '../utils/api';
import { getResponsiveImageUrl } from '../utils/api';
import toast from 'react-hot-toast';
import LazyImage from '../components/LazyImage';
import HeroPhamLong from '../components/HeroPhamLong';
import YoutubeVideoSection from '../components/YoutubeVideoSection';
import PurchaseStepsSection from '../components/PurchaseStepsSection';
import PromoActionSection from '../components/PromoActionSection';
import CategoryAccountSection from '../components/CategoryAccountSection';
import SubcategoryGrid from '../components/SubcategoryGrid';
import PaginationNav from '../components/Pagination';

// Skeleton loader for category cards
const SkeletonCategoryCard = () => (
  <div className="card animate-pulse">
    <div className="w-full h-40 bg-slate-200 dark:bg-slate-700 rounded-t-lg mb-2" />
    <div className="h-3 bg-slate-200 dark:bg-slate-700 rounded w-3/4 mx-auto mb-1" />
    <div className="h-3 bg-slate-200 dark:bg-slate-700 rounded w-1/2 mx-auto" />
  </div>
);

const Home = () => {
  const navigate = useNavigate();
  const [selectedParent, setSelectedParent] = useState(null); // Category cha đang chọn (để hiển thị subcategories)
  const [selectedSubcategory, setSelectedSubcategory] = useState(null); // Danh mục con đang chọn (để lọc accounts)
  const accountsRef = useRef(null);
  const { isAuthenticated } = useAuthStore();
  const { data: userData } = useUserProfile();
  
  // Buy Now Modal state
  const [showBuyNowModal, setShowBuyNowModal] = useState(false);
  const [selectedAccount, setSelectedAccount] = useState(null);
  const [buyingNow, setBuyingNow] = useState(false);

  // Accounts display limit — show 12 at a time, reset on filter change
  const [displayLimit, setDisplayLimit] = useState(12);
  const PAGE_SIZE = 12;

  // Filter state
  const [filters, setFilters] = useState({
    priceRange: 'all',
    sortBy: 'default',
    searchName: '',
    searchCode: '',
  });

  // Temporary input states (before clicking "Tìm kiếm")
  const [tempSearchName, setTempSearchName] = useState('');
  const [tempSearchCode, setTempSearchCode] = useState('');

  // Fetch sliders
  const { data: sliders, loading: slidersLoading } = useSliders();

  // Preload ảnh banner được inject từ App.jsx ngay khi sliders về — xem
  // App.jsx để ảnh tải song song với JS chunk (LCP).

  // Fetch categories
  const { data: categories, loading: categoriesLoading } = useCategories();

  // Fetch all accounts (for grouping by category)
  // Chỉ tải 200 bản ghi đầu: trước đây limit=1000 kéo 72KB dữ liệu về rồi
  // nhóm client-side → tốn băng thông và chuỗi hoá object nặng trên main thread.
  // Phần còn lại được tải thêm theo yêu cầu (loadMore) khi user bấm "Xem thêm".
  const {
    accounts: allAccounts,
    loading: accountsLoading,
    pagination: accountsPagination,
    loadingMore: accountsLoadingMore,
    loadMore: loadMoreAccounts,
  } = useAccountList({ limit: 200, status: 'available' });

  // Số đếm tài khoản theo danh mục — lấy từ server (nhẹ, chính xác).
  // Không đếm client-side vì danh sách đã được phân trang 200/lần.
  const counts = useAccountCountsStore((s) => s.counts);
  const subcounts = useAccountCountsStore((s) => s.subcounts);
  const fetchCounts = useAccountCountsStore((s) => s.fetchCounts);

  useEffect(() => {
    fetchCounts().catch(() => {});
  }, [fetchCounts]);

  // Determine data to display
  // Categories: skeleton during initial load, real data when loaded, empty state when no data
  const categoriesLoaded = !categoriesLoading && Array.isArray(categories);
  const displayCategories = categoriesLoaded ? categories : [];

  // All accounts: skeleton during initial load, real data when loaded
  const accountsLoaded = !accountsLoading && Array.isArray(allAccounts);
  const displayAllAccounts = accountsLoaded ? allAccounts : [];

  // Group accounts by category
  const accountsByCategory = useMemo(() => {
    const grouped = {};
    displayAllAccounts.forEach((account) => {
      const catId = account.category?._id;
      if (catId) {
        if (!grouped[catId]) grouped[catId] = [];
        grouped[catId].push(account);
      }
    });
    return grouped;
  }, [displayAllAccounts]);

  // Còn bản ghi trên server chưa tải về không?
  // (server chỉ trả total khi limit < 500; limit=200 → có total)
  const hasMoreOnServer = useMemo(() => {
    const total = accountsPagination?.total;
    if (total === null || total === undefined) return false;
    return displayAllAccounts.length < total;
  }, [accountsPagination, displayAllAccounts]);

  // Filter accounts based on selected subcategory and filters
  const filteredAccounts = useMemo(() => {
    let result = displayAllAccounts;

    // Filter by category hierarchy
    if (selectedSubcategory) {
      // Lọc theo subcategory (ưu tiên cao nhất)
      result = result.filter(account => account.category?._id === selectedSubcategory._id);
    } else if (selectedParent) {
      // Lọc theo parent category khi không chọn subcategory
      const parentId = selectedParent._id;
      const subcategoryIds = selectedParent.subcategories?.map(sub => sub._id) || [];
      
      result = result.filter(account => {
        const accountCatId = account.category?._id;
        // Lấy accounts thuộc danh mục cha hoặc bất kỳ danh mục con nào
        return accountCatId === parentId || subcategoryIds.includes(accountCatId);
      });
    }

    // Filter by price range
    if (filters.priceRange !== 'all') {
      const priceRanges = {
        'under_50k': { min: 0, max: 50000 },
        '50k_100k': { min: 50000, max: 100000 },
        '100k_500k': { min: 100000, max: 500000 },
        'over_500k': { min: 500000, max: Infinity }
      };
      const range = priceRanges[filters.priceRange];
      if (range) {
        result = result.filter(acc => acc.price >= range.min && acc.price <= range.max);
      }
    }

    // Filter by search name
    if (filters.searchName) {
      result = result.filter(acc =>
        acc.title.toLowerCase().includes(filters.searchName.toLowerCase())
      );
    }

    // Filter by search code
    if (filters.searchCode) {
      result = result.filter(acc =>
        acc.code?.toLowerCase().includes(filters.searchCode.toLowerCase())
      );
    }

    // Sort
    if (filters.sortBy !== 'default') {
      const sorted = [...result];
      switch(filters.sortBy) {
        case 'price_asc':
          sorted.sort((a, b) => a.price - b.price);
          break;
        case 'price_desc':
          sorted.sort((a, b) => b.price - a.price);
          break;
        case 'name_asc':
          sorted.sort((a, b) => a.title.localeCompare(b.title));
          break;
        case 'name_desc':
          sorted.sort((a, b) => b.title.localeCompare(a.title));
          break;
        default:
          break;
      }
      return sorted;
    }

    return result;
  }, [selectedParent, selectedSubcategory, displayAllAccounts, filters]);

  // Handle category click - check if has subcategories
  const handleCategoryClick = useCallback((category) => {
    setDisplayLimit(PAGE_SIZE); // reset to first page on category change
    setFilters(prev => ({ ...prev, sortBy: 'price_desc' })); // auto sort by highest price first
    const hasSubs = category.subcategories && category.subcategories.length > 0;

    if (hasSubs) {
      setSelectedParent(category);
      setSelectedSubcategory(null);
      setTimeout(() => {
        window.scrollTo({ top: window.innerHeight * 0.6, behavior: 'smooth' });
      }, 100);
    } else {
      setSelectedParent(category);
      setSelectedSubcategory(null);
      setTimeout(() => {
        accountsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 100);
    }
  }, []);

  // Handle subcategory selection
  const handleSubcategoryClick = useCallback((subcategory) => {
    setDisplayLimit(PAGE_SIZE);
    setFilters(prev => ({ ...prev, sortBy: 'price_desc' })); // auto sort by highest price first
    setSelectedSubcategory(subcategory);
    setTimeout(() => {
      accountsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 100);
  }, []);

  // Filter handlers — stable references so child components don't re-render unnecessarily
  const handleApplyFilters = useCallback(() => {
    setDisplayLimit(PAGE_SIZE); // reset to first page on new filter
    setFilters((prev) => ({
      ...prev,
      searchName: tempSearchName,
      searchCode: tempSearchCode,
    }));
    setTimeout(() => {
      accountsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 100);
  }, [tempSearchName, tempSearchCode]);

  const handleResetFilters = useCallback(() => {
    setDisplayLimit(PAGE_SIZE);
    setFilters({
      priceRange: 'all',
      sortBy: 'default',
      searchName: '',
      searchCode: '',
    });
    setTempSearchName('');
    setTempSearchCode('');
  }, []);

  const handleBuyNow = useCallback(async (e, account) => {
    e.preventDefault();
    e.stopPropagation();

    if (!isAuthenticated) {
      window.dispatchEvent(new CustomEvent('openAuthDrawer', { detail: { view: 'login' } }));
      sessionStorage.setItem('buyNowAccount', JSON.stringify(account));
      return;
    }

    setSelectedAccount(account);
    setShowBuyNowModal(true);
  }, [isAuthenticated]);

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

  return (
    <div className="min-h-screen">
      {/* SEO — App.jsx <SEOHead /> (or this page's child <SEOHead>) reads
          settings from useSettingsStore, so whatever the admin saved in
          Settings → SEO flows through automatically. No hardcoded
          title/description/keywords here on purpose. */}

      <HeroPhamLong sliders={sliders} loading={slidersLoading} />

      <div className="pt-4">
        {/* Categories */}
        <section className="py-2">
          <div className="container-custom">
            <div className="section-title-banner">
              <span className="section-title-banner__text">
                <span className="accent">Danh mục</span> Game
              </span>
            </div>

            {/* "Tất cả" button - reset to default view */}
            {(selectedParent || selectedSubcategory) && (
              <div className="mb-2">
                <button
                  onClick={() => {
                    setSelectedParent(null);
                    setSelectedSubcategory(null);
                  }}
                  className="text-sm text-primary hover:text-primary-light font-medium flex items-center gap-1"
                >
                  <FiChevronRight className="w-4 h-4 rotate-180" />
                  <span>Tất cả danh mục</span>
                </button>
              </div>
            )}

            {/* Show skeleton while loading, real data when loaded, empty state if no categories */}
            {categoriesLoading ? (
              <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-1.5">
                {[1, 2, 3, 4].map((i) => (
                  <SkeletonCategoryCard key={i} />
                ))}
              </div>
            ) : displayCategories.length === 0 ? (
              <div className="card text-center py-4">
                <p className="text-slate-500 dark:text-slate-400 text-sm">
                  Chưa có danh mục nào. Vui lòng quay lại sau.
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-1.5 items-stretch">
                {displayCategories.map((category) => {
                  // Fetch count for this category from pagination.total when displaying
                  // For now, use local group count as fallback
                  const count = (accountsByCategory[category._id] || []).length;
                  const hasSubs = category.subcategories && category.subcategories.length > 0;
                  const isActive = selectedParent?._id === category._id;
                  
                  // Tính tổng số sản phẩm thuộc tất cả danh mục con
                  const totalProductsInSubs = hasSubs 
                    ? category.subcategories.reduce((total, sub) => {
                        return total + (accountsByCategory[sub._id] || []).length;
                      }, 0)
                    : 0;
                  
                  return (
                    <button
                      key={category._id}
                      onClick={() => handleCategoryClick(category)}
                      className={`category-card ${isActive ? 'ring-2 ring-primary shadow-lg' : ''}`}
                    >
                      {/* Image container - chiều cao cố định 120px từ CSS */}
                      <div className="category-card__image">
                        {category.thumbnail ? (
                          <LazyImage
                            src={category.thumbnail}
                            alt={category.name}
                            className="w-full h-full"
                            objectFit="contain"
                            skeletonClassName="rounded-lg"
                            srcSet={getResponsiveImageUrl(category.thumbnail, [320, 640, 960])}
                            sizes="(max-width: 640px) 50vw, (max-width: 1024px) 25vw, 320px"
                          />
                        ) : (
                          <div className="w-full h-full bg-gradient-to-br from-blue-700 via-blue-600 to-sky-300 flex items-center justify-center">
                            <span className="text-white text-2xl font-bold opacity-50">
                              {category.name.charAt(0)}
                            </span>
                          </div>
                        )}
                      </div>

                      {/* Content container */}
                      <div className="category-card__content">
                        {/* Title */}
                        <h3 className="category-card__title">
                          {category.name}
                        </h3>

                        {/* Description */}
                        <p className="category-card__description">
                          {category.description || '\u00A0'}
                        </p>

                        {/* Count */}
                        <div className="category-count">
                          {hasSubs ? (
                            // Danh mục cha có subcategories
                            <div className="flex items-center gap-1">
                              <div className="flex items-center gap-1">
                                <span className="category-count__num">{category.subcategories.length}</span>
                                <span className="category-count__label">danh mục</span>
                              </div>
                              <div>-</div>
                              <div className="flex items-center gap-1">
                                <span className="category-count__num text-xs">{totalProductsInSubs}</span>
                                <span className="category-count__label">sản phẩm</span>
                              </div>
                            </div>
                          ) : count > 0 ? (
                            // Danh mục không có sub nhưng có sản phẩm
                            <>
                              <span className="category-count__num">{count}</span>
                              <span className="category-count__label">tài khoản</span>
                            </>
                          ) : (
                            // Danh mục trống
                            <span className="category-count__label">Sắp có</span>
                          )}
                        </div>
                      </div>
                      
                      {/* Badge - absolute positioned */}
                      {hasSubs && (
                        <div className="category-card__badge">
                          {category.subcategories.length} danh mục
                        </div>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </section>

        {/* Filter Bar - Chỉ hiển thị khi không chọn danh mục cha */}
        {!(selectedParent && !selectedSubcategory) && (
        <section className="py-2">
          <div className="container-custom">
            <div className="card p-2">
              <div className="flex flex-wrap items-end gap-2">
                {/* Dropdown Khoảng giá */}
                <div className="flex-1 min-w-[120px]">
                  <label htmlFor="filter-price" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Khoảng giá
                  </label>
                  <select
                    id="filter-price"
                    value={filters.priceRange}
                    onChange={(e) => setFilters(prev => ({ ...prev, priceRange: e.target.value }))}
                    className="input-field w-full text-sm py-1"
                  >
                    <option value="all">Tất cả</option>
                    <option value="under_50k">Dưới 50.000đ</option>
                    <option value="50k_100k">50.000đ - 100.000đ</option>
                    <option value="100k_500k">100.000đ - 500.000đ</option>
                    <option value="over_500k">Trên 500.000đ</option>
                  </select>
                </div>

                {/* Dropdown Sắp xếp */}
                <div className="flex-1 min-w-[120px]">
                  <label htmlFor="filter-sort" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Sắp xếp
                  </label>
                  <select
                    id="filter-sort"
                    value={filters.sortBy}
                    onChange={(e) => setFilters(prev => ({ ...prev, sortBy: e.target.value }))}
                    className="input-field w-full text-sm py-1"
                  >
                    <option value="default">Mặc định</option>
                    <option value="price_asc">Giá: Thấp → Cao</option>
                    <option value="price_desc">Giá: Cao → Thấp</option>
                    <option value="name_asc">Tên: A → Z</option>
                    <option value="name_desc">Tên: Z → A</option>
                  </select>
                </div>

                {/* Tìm kiếm tên */}
                <div className="flex-1 min-w-[140px]">
                  <label htmlFor="filter-name" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Tìm tên sản phẩm
                  </label>
                  <input
                    id="filter-name"
                    type="text"
                    value={tempSearchName}
                    onChange={(e) => setTempSearchName(e.target.value)}
                    placeholder="Nhập tên tài khoản..."
                    className="input-field w-full text-sm py-1"
                  />
                </div>

                {/* Mã tài khoản */}
                <div className="flex-1 min-w-[120px]">
                  <label htmlFor="filter-code" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Mã tài khoản
                  </label>
                  <input
                    id="filter-code"
                    type="text"
                    value={tempSearchCode}
                    onChange={(e) => setTempSearchCode(e.target.value)}
                    placeholder="VD: ACC123"
                    className="input-field w-full text-sm py-1"
                  />
                </div>

                {/* Nút Tìm kiếm */}
                <button
                  onClick={handleApplyFilters}
                  className="btn-primary px-3 py-1 text-sm flex items-center gap-1 whitespace-nowrap"
                >
                  <FiSearch className="w-3 h-3" />
                  <span>Tìm kiếm</span>
                </button>

                {/* Nút Hủy bỏ */}
                <button
                  onClick={handleResetFilters}
                  className="btn-secondary px-3 py-1 text-sm flex items-center gap-1 whitespace-nowrap"
                >
                  <FiX className="w-3 h-3" />
                  <span>Hủy bỏ</span>
                </button>
              </div>

              {/* Active filters indicator */}
              {(filters.priceRange !== 'all' || filters.sortBy !== 'default' || filters.searchName || filters.searchCode) && (
                <div className="mt-2 flex flex-wrap gap-1">
                  {filters.priceRange !== 'all' && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-primary/20 text-primary text-xs rounded">
                      Giá: {filters.priceRange.replace('_', ' ')}
                    </span>
                  )}
                  {filters.sortBy !== 'default' && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-primary/20 text-primary text-xs rounded">
                      Sắp xếp: {filters.sortBy.replace('_', ' ')}
                    </span>
                  )}
                  {filters.searchName && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-primary/20 text-primary text-xs rounded">
                      Tên: "{filters.searchName}"
                    </span>
                  )}
                  {filters.searchCode && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-primary/20 text-primary text-xs rounded">
                      Mã: "{filters.searchCode}"
                    </span>
                  )}
                </div>
              )}
            </div>
          </div>
        </section>
        )}
      </div>

      {/* Subcategory Grid - Hiển thị khi đã chọn category cha có danh mục con */}
      {selectedParent && !selectedSubcategory && selectedParent.subcategories?.length > 0 && (
        <SubcategoryGrid
          parentCategory={selectedParent}
          subcategories={selectedParent.subcategories}
          onSelectSubcategory={handleSubcategoryClick}
          accountsByCategory={accountsByCategory}
        />
      )}

      {/* Filtered Accounts Section - Hiển thị khi: không chọn gì, chọn subcategory, hoặc chọn parent không có subcategories */}
      {!(selectedParent && selectedParent.subcategories?.length > 0 && !selectedSubcategory) ? (
      <section className="py-2" ref={accountsRef}>
        <div className="container-custom">
          {/* Section Header */}
          <div className="flex items-center justify-between mb-2">
            <h2 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
              {selectedSubcategory ? (
                <>
                  {selectedSubcategory.thumbnail && (
                    <LazyImage
                      src={selectedSubcategory.thumbnail}
                      alt={selectedSubcategory.name}
                      className="w-6 h-6 rounded object-cover"
                      eager
                      width={24}
                      height={24}
                    />
                  )}
                  {selectedSubcategory.name}
                  {/* Breadcrumb - click parent to go back to subcategory grid */}
                  {selectedParent && (
                    <button
                      onClick={() => setSelectedSubcategory(null)}
                      className="text-xs text-primary hover:text-primary-light ml-2 flex items-center gap-1"
                    >
                      <FiChevronLeft className="w-3 h-3" />
                      <span>{selectedParent.name}</span>
                    </button>
                  )}
                </>
              ) : selectedParent ? (
                <>
                  {selectedParent.thumbnail && (
                    <LazyImage
                      src={selectedParent.thumbnail}
                      alt={selectedParent.name}
                      className="w-6 h-6 rounded object-cover"
                      eager
                      width={24}
                      height={24}
                    />
                  )}
                  {selectedParent.name}
                </>
              ) : (
                'Tất cả tài khoản'
              )}
            </h2>
            <div className="text-xs text-slate-600 dark:text-slate-400">
              {(() => {
                // Đếm đúng: nếu không có bộ lọc client-side thì dùng total từ
                // server (danh sách đang được tải phân trang, 200/lần).
                const hasClientFilter =
                  filters.priceRange !== 'all' ||
                  filters.sortBy !== 'default' ||
                  !!filters.searchName ||
                  !!filters.searchCode;
                const serverTotal = accountsPagination?.total;
                const totalKnown = !hasClientFilter && serverTotal !== null && serverTotal !== undefined;

                if (totalKnown) {
                  return displayLimit < serverTotal
                    ? `Hiển thị ${Math.min(displayLimit, filteredAccounts.length)} / ${serverTotal} tài khoản`
                    : `${serverTotal} tài khoản`;
                }
                return filteredAccounts.length > displayLimit
                  ? `Hiển thị ${displayLimit} / ${filteredAccounts.length} tài khoản`
                  : `${filteredAccounts.length} tài khoản`;
              })()}
            </div>
          </div>

          {/* Accounts Grid */}
          {accountsLoading ? (
            <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
              {[1, 2, 3, 4, 5, 6, 7, 8].map((i) => (
                <AccountCardSkeleton key={i} />
              ))}
            </div>
          ) : filteredAccounts.length === 0 ? (
            <div className="card text-center py-4">
              <p className="text-slate-500 dark:text-slate-400 text-sm">
                Danh mục này chưa có tài khoản nào.
              </p>
            </div>
          ) : (
            <>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
                {filteredAccounts.slice(0, displayLimit).map((account) => (
                  <AccountCard
                    key={account._id}
                    account={account}
                    onBuyNow={(e) => handleBuyNow(e, account)}
                  />
                ))}
              </div>

              {/* Load more / Pagination */}
              {(filteredAccounts.length > displayLimit || hasMoreOnServer) && (
                <div className="mt-4 flex flex-col items-center gap-3">
                  {filteredAccounts.length > displayLimit && (
                    <PaginationNav
                      currentPage={Math.ceil(displayLimit / PAGE_SIZE)}
                      totalPages={Math.ceil(filteredAccounts.length / PAGE_SIZE)}
                      onPageChange={(page) => setDisplayLimit(page * PAGE_SIZE)}
                      siblingsCount={1}
                    />
                  )}
                  <button
                    onClick={() => {
                      // Nếu đã hiển thị hết phần đang có trong RAM → tải thêm
                      // trang tiếp theo từ server; ngược lại chỉ mở rộng
                      // hiển thị client-side.
                      if (filteredAccounts.length <= displayLimit) {
                        loadMoreAccounts();
                        setDisplayLimit((prev) => prev + PAGE_SIZE);
                      } else {
                        setDisplayLimit((prev) => prev + PAGE_SIZE);
                      }
                    }}
                    disabled={accountsLoadingMore}
                    className="btn-secondary text-sm px-6 py-2 disabled:opacity-60 disabled:cursor-not-allowed"
                  >
                    {accountsLoadingMore
                      ? 'Đang tải...'
                      : filteredAccounts.length > displayLimit
                        ? `Xem thêm (${Math.min(PAGE_SIZE, filteredAccounts.length - displayLimit)} tiếp)`
                        : 'Xem thêm'}
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      </section>
      ) : null}

      <PurchaseStepsSection />
      <PromoActionSection />

      {/* Video YouTube — lấy link admin đã lưu ở Sliders, đặt ngay trước Footer */}
      <YoutubeVideoSection sliders={sliders} />

      {/* Buy Now Modal */}
      <BuyNowModal
        isOpen={showBuyNowModal}
        account={selectedAccount}
        loading={buyingNow}
        onClose={() => setShowBuyNowModal(false)}
        onConfirm={handleConfirmBuyNow}
        userBalance={userData?.balance}
      />
    </div>
  );
};

export default Home;
