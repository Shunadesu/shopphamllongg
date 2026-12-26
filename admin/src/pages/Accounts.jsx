import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { format } from 'date-fns';
import { vi } from 'date-fns/locale';
import api, { getImageUrl } from '../utils/api';
import toast from 'react-hot-toast';
import { FiPlus, FiEdit2, FiTrash2, FiSearch, FiRefreshCw, FiStar, FiImage, FiCheckSquare, FiShield, FiX } from 'react-icons/fi';
import { TableSkeleton, FilterSkeleton } from '../components/SkeletonLoader';
import ImageGalleryModal from '../components/ImageGalleryModal';

export default function Accounts() {
  const queryClient = useQueryClient();
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('');
  const [selectedSubcategory, setSelectedSubcategory] = useState('');
  const [subcategories, setSubcategories] = useState([]);
  const [statusFilter, setStatusFilter] = useState('');
  const [activeTab, setActiveTab] = useState('all'); // 'all' | 'sold'
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(20);
  const [gallery, setGallery] = useState({ urls: [], index: 0 }); // { urls: string[], index: number }
  const [manualModal, setManualModal] = useState(null); // { account, defaultOutcome }
  const [manualNote, setManualNote] = useState('');

  // Collect all images from an account (thumbnail + images array)
  const getAllImages = (account) => {
    const imgs = [];
    if (account.thumbnail) imgs.push(account.thumbnail);
    if (Array.isArray(account.images)) {
      account.images.forEach((img) => {
        const url = typeof img === 'string' ? img : img.url;
        if (url && !imgs.includes(url)) imgs.push(url);
      });
    }
    return imgs;
  };

  // Trích số thứ tự từ mã "TÀI KHOẢN FO4 #N" → trả về "N" (string)
  // hoặc null nếu không parse được.
  const extractSeq = (code) => {
    if (!code || typeof code !== 'string') return null;
    const match = code.match(/#(\d+)$/);
    return match ? match[1] : null;
  };

  // Use admin endpoint to get full account data
  const { data: accountsData, isLoading } = useQuery({
    queryKey: ['admin-accounts', activeTab, selectedCategory, selectedSubcategory, statusFilter, searchTerm, page, limit],
    queryFn: async () => {
      let url = `/admin/accounts?page=${page}&limit=${limit}&`;
      if (selectedCategory) url += `category=${selectedCategory}&`;
      if (selectedSubcategory) url += `subcategory=${selectedSubcategory}&`;
      // Tab "Đã bán" luôn gắn status=sold, bỏ qua statusFilter
      if (activeTab === 'sold') {
        url += `status=sold&`;
      } else if (statusFilter) {
        url += `status=${statusFilter}&`;
      }
      if (searchTerm) url += `search=${encodeURIComponent(searchTerm)}&`;
      const { data } = await api.get(url);
      return data;
    },
  });

  const { data: categories } = useQuery({
    queryKey: ['categories'],
    queryFn: async () => {
      const { data } = await api.get('/categories');
      return data;
    },
  });

  // Fetch subcategories when category changes
  const fetchSubcategories = async (categoryId) => {
    if (categoryId) {
      const { data } = await api.get(`/categories/${categoryId}/subcategories`);
      setSubcategories(data || []);
      // Reset subcategory selection when category changes
      setSelectedSubcategory('');
    } else {
      setSubcategories([]);
      setSelectedSubcategory('');
    }
  };

  // Update query to include subcategories
  const { data: categoriesWithSub } = useQuery({
    queryKey: ['categories-all'],
    queryFn: async () => {
      const { data } = await api.get('/categories/all');
      return data;
    },
  });

  // Toggle hot mutation
  const toggleHotMutation = useMutation({
    mutationFn: (id) => api.put(`/admin/accounts/${id}/toggle-hot`),
    onSuccess: (res) => {
      queryClient.invalidateQueries(['admin-accounts']);
      toast.success(res.data?.message || 'Đã cập nhật');
    },
    onError: (error) => {
      toast.error(error.response?.data?.message || 'Có lỗi xảy ra');
    },
  });

  // Kiểm tra đăng nhập tự động (Playwright); nếu gặp CAPTCHA/OTP thì mở modal xác nhận tay.
  const verifyMutation = useMutation({
    mutationFn: (id) => api.post(`/admin/accounts/${id}/verify`),
    onSuccess: (res, id) => {
      queryClient.invalidateQueries(['admin-accounts']);
      const status = res.data?.verificationStatus;
      if (status === 'needs_manual' || status === 'error') {
        setManualModal({ id, account: accountsData?.accounts?.find((a) => a._id === id) || null });
        setManualNote('');
        toast(res.data?.message || 'Cần xác minh thủ công');
      } else if (status === 'ok') {
        toast.success('Đăng nhập thành công, đã báo Telegram');
      } else {
        toast.error(`${res.data?.message || 'Đăng nhập thất bại'} (${res.data?.verificationNote || ''})`);
      }
    },
    onError: (error) => {
      toast.error(error.response?.data?.message || 'Có lỗi khi kiểm tra tài khoản');
    },
  });

  // Xác nhận thủ công kết quả đăng nhập, vẫn báo Telegram.
  const manualVerifyMutation = useMutation({
    mutationFn: ({ id, outcome, note }) =>
      api.post(`/admin/accounts/${id}/verify/manual`, { outcome, note }),
    onSuccess: (res) => {
      queryClient.invalidateQueries(['admin-accounts']);
      setManualModal(null);
      setManualNote('');
      toast.success(res.data?.message || 'Đã lưu kết quả, đã báo Telegram');
    },
    onError: (error) => {
      toast.error(error.response?.data?.message || 'Có lỗi khi lưu kết quả kiểm tra');
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id) => api.delete(`/admin/accounts/${id}`),
    onSuccess: () => {
      queryClient.invalidateQueries(['admin-accounts']);
      toast.success('Xóa tài khoản thành công');
    },
    onError: (error) => {
      toast.error(error.response?.data?.message || 'Có lỗi xảy ra');
    },
  });

  const handleDelete = (id) => {
    if (window.confirm('Bạn có chắc muốn xóa tài khoản này?')) {
      deleteMutation.mutate(id);
    }
  };

  const handleRefresh = () => {
    setSearchTerm('');
    setSelectedCategory('');
    setSelectedSubcategory('');
    setSubcategories([]);
    setStatusFilter('');
    setPage(1);
    queryClient.invalidateQueries(['admin-accounts']);
    toast.success('Đã làm mới dữ liệu');
  };

  // Reset to page 1 when filters change
  const handleFilterChange = (setter) => (value) => {
    setter(value);
    setPage(1);
  };

  const handleLimitChange = (newLimit) => {
    setLimit(newLimit);
    setPage(1);
  };

  const getStatusBadge = (status) => {
    const statusMap = {
      available: { text: 'Còn hàng', class: 'badge-success' },
      sold: { text: 'Đã bán', class: 'badge-danger' },
      reserved: { text: 'Đang giữ', class: 'badge-warning' },
    };
    return statusMap[status] || statusMap.available;
  };

  const getVerificationBadge = (status) => {
    const map = {
      unchecked: { text: 'Chưa kiểm tra', class: 'badge-info' },
      ok: { text: 'OK (tự động)', class: 'badge-success' },
      manual_ok: { text: 'OK (thủ công)', class: 'badge-success' },
      failed: { text: 'Sai đăng nhập', class: 'badge-danger' },
      manual_failed: { text: 'Sai (thủ công)', class: 'badge-danger' },
      needs_manual: { text: 'Cần xác minh tay', class: 'badge-warning' },
      error: { text: 'Lỗi kiểm tra', class: 'badge-warning' },
    };
    return map[status] || map.unchecked;
  };

  if (isLoading) {
    return (
      <div className="space-y-6">
        {/* Header Skeleton */}
        <div className="flex items-center justify-between">
          <div>
            <div className="h-9 bg-slate-700 rounded w-48 animate-pulse" />
            <div className="h-5 bg-slate-800 rounded w-36 mt-2 animate-pulse" />
          </div>
          <div className="h-10 bg-slate-700 rounded-lg w-40 animate-pulse" />
        </div>

        {/* Filter Skeleton */}
        <FilterSkeleton />

        {/* Table Skeleton */}
        <TableSkeleton rows={8} />
      </div>
    );
  }

  return (
    <div className="space-y-2">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-3xl font-bold text-slate-100">
            {activeTab === 'sold' ? 'Tài khoản đã bán' : 'Tài khoản game'}
          </h1>
          <p className="text-slate-400 mt-1">
            {activeTab === 'sold' ? 'Danh sách acc đã bán và người mua' : 'Quản lý tài khoản game'}
            {accountsData?.pagination?.total != null && (
              <span className="ml-2 text-slate-500">({accountsData.pagination.total} tài khoản)</span>
            )}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button onClick={handleRefresh} className="btn-secondary flex items-center gap-2">
            <FiRefreshCw /> Làm mới
          </button>
          {activeTab === 'sold' ? (
            <Link to="/sold-accounts" className="btn-primary flex items-center gap-2">
              <FiCheckSquare /> Thống kê &amp; chi tiết
            </Link>
          ) : (
            <Link to="/accounts/add" className="btn-primary flex items-center gap-2">
              <FiPlus /> Thêm tài khoản
            </Link>
          )}
        </div>
      </div>

      {/* Tabs */}
      <div className="flex items-center gap-2 border-b border-slate-700">
        <button
          onClick={() => {
            setActiveTab('all');
            setPage(1);
          }}
          className={`px-4 py-2 text-sm font-medium transition-all border-b-2 -mb-px ${
            activeTab === 'all'
              ? 'border-cyan-400 text-cyan-400'
              : 'border-transparent text-slate-400 hover:text-slate-200'
          }`}
        >
          Tất cả tài khoản
        </button>
        <button
          onClick={() => {
            setActiveTab('sold');
            setPage(1);
          }}
          className={`px-4 py-2 text-sm font-medium transition-all border-b-2 -mb-px flex items-center gap-2 ${
            activeTab === 'sold'
              ? 'border-cyan-400 text-cyan-400'
              : 'border-transparent text-slate-400 hover:text-slate-200'
          }`}
        >
          <FiCheckSquare />
          Đã bán
        </button>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap gap-2">
        <div className="flex-1 min-w-52 relative">
          <FiSearch className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={searchTerm}
            onChange={(e) => handleFilterChange(setSearchTerm)(e.target.value)}
            placeholder="Tìm kiếm tài khoản..."
            className="input-field pl-11 w-full"
          />
        </div>
        <select
          value={selectedCategory}
          onChange={(e) => {
            handleFilterChange(setSelectedCategory)(e.target.value);
            fetchSubcategories(e.target.value);
          }}
          className="input-field w-52"
        >
          <option value="">Tất cả danh mục</option>
          {categoriesWithSub?.map((cat) => (
            <option key={cat._id} value={cat._id}>
              {cat.name}
            </option>
          ))}
        </select>
        <select
          value={selectedSubcategory}
          onChange={(e) => handleFilterChange(setSelectedSubcategory)(e.target.value)}
          className="input-field w-44"
          disabled={!selectedCategory || subcategories.length === 0}
        >
          <option value="">Tất cả danh mục con</option>
          {subcategories.map((sub) => (
            <option key={sub._id} value={sub._id}>
              {sub.name}
            </option>
          ))}
        </select>
        {activeTab !== 'sold' && (
          <select
            value={statusFilter}
            onChange={(e) => handleFilterChange(setStatusFilter)(e.target.value)}
            className="input-field w-44"
          >
            <option value="">Tất cả trạng thái</option>
            <option value="available">Còn hàng</option>
            <option value="sold">Đã bán</option>
            <option value="reserved">Đang giữ</option>
          </select>
        )}
        <select
          value={limit}
          onChange={(e) => handleLimitChange(Number(e.target.value))}
          className="input-field w-36"
        >
          <option value={10}>10 / trang</option>
          <option value={20}>20 / trang</option>
          <option value={50}>50 / trang</option>
          <option value={100}>100 / trang</option>
        </select>
      </div>

      {/* Accounts Table */}
      <div className="table-container overflow-x-auto">
        <table className="table">
          <thead>
            <tr>
              <th className="w-16">Hình</th>
              <th>Tiêu đề</th>
              <th>Mã</th>
              <th className="w-20">STT</th>
              <th>Danh mục</th>
              <th>Danh mục con</th>
              <th>Tài khoản / Mật khẩu</th>
              <th>Thông tin</th>
              <th>Giá gốc</th>
              <th>% Giảm</th>
              <th>Giá bán</th>
              <th className="w-16">Hot</th>
              <th>Hàng đợi</th>
              <th className="max-w-48">Mô tả</th>
              <th>Trạng thái</th>
              {activeTab === 'sold' && <th>Người mua</th>}
              {activeTab === 'sold' && <th className="w-32">Ngày bán</th>}
              <th className="w-36">Kiểm tra acc</th>
              <th className="w-24">Thao tác</th>
            </tr>
          </thead>
          <tbody>
            {accountsData?.accounts?.length > 0 ? (
              accountsData.accounts.map((account) => (
                <tr key={account._id} className="align-top">
                  {/* Hình */}
                  <td>
                    {(() => {
                      const allImages = getAllImages(account);
                      if (!allImages.length) {
                        return (
                          <div className="w-14 h-14 rounded-lg bg-slate-700 border border-slate-600 flex items-center justify-center text-slate-500">
                            <FiImage />
                          </div>
                        );
                      }
                      // Hiển thị tối đa 4 thumbnail trong grid 2x2
                      const visible = allImages.slice(0, 4);
                      const extra = allImages.length - 4;
                      return (
                        <div className="flex flex-col gap-1">
                          <div
                            className="grid grid-cols-2 gap-0.5 rounded-lg overflow-hidden cursor-pointer"
                            style={{ width: 68, height: 68 }}
                            onClick={() => setGallery({ urls: allImages.map(url => getImageUrl(url)), index: 0 })}
                          >
                            {visible.map((url, i) => (
                              <div key={i} className="relative bg-slate-700">
                                <img
                                  src={getImageUrl(url)}
                                  alt=""
                                  className="w-full h-full object-cover"
                                />
                                {/* Số thứ tự */}
                                <span className="absolute top-0.5 left-0.5 bg-black/60 text-white text-[10px] font-bold px-1 rounded leading-none">
                                  {i + 1}
                                </span>
                              </div>
                            ))}
                            {/* Ô dư nếu chưa đủ 4 */}
                            {visible.length < 4 &&
                              Array.from({ length: 4 - visible.length }).map((_, i) => (
                                <div key={`empty-${i}`} className="bg-slate-800" />
                              ))}
                          </div>
                          {/* Số ảnh còn lại */}
                          {extra > 0 && (
                            <span
                              className="text-[10px] text-slate-400 text-center cursor-pointer hover:text-cyan-400"
                              onClick={() => setGallery({ urls: allImages.map(url => getImageUrl(url)), index: 0 })}
                            >
                              +{extra} ảnh
                            </span>
                          )}
                        </div>
                      );
                    })()}
                  </td>

                  {/* Tiêu đề */}
                  <td className="font-medium text-slate-100 max-w-xs">
                    <div className="truncate" title={account.title}>{account.title}</div>
                  </td>

                  {/* Mã tài khoản */}
                  <td>
                    <span
                      className="text-xs font-mono text-slate-400 whitespace-nowrap"
                      title={account.code || ''}
                    >
                      {account.code || '-'}
                    </span>
                  </td>

                  {/* STT — số thứ tự trích từ mã */}
                  <td>
                    {(() => {
                      const seq = extractSeq(account.code);
                      if (!seq) return <span className="text-slate-600">-</span>;
                      return (
                        <span className="text-xs font-mono text-cyan-400 font-semibold whitespace-nowrap">
                          #{seq}
                        </span>
                      );
                    })()}
                  </td>

                  {/* Danh mục */}
                  <td>
                    <span className="text-sm text-slate-300">
                      {(account.category || account.categoryId)?.name || '-'}
                    </span>
                  </td>

                  <td>
                    <span className="text-sm text-slate-300">
                      {account.subcategory?.name || account.subcategoryId?.name || ''}
                    </span>
                  </td>

                  {/* Tài khoản / Mật khẩu */}
                  <td className="text-sm min-w-40">
                    <div className="text-slate-300 truncate" title={account.username || ''}>
                      TK: {account.username || '-'}
                    </div>
                    <div className="text-slate-400 truncate" title={account.password || ''}>
                      MK1: {account.password || '-'}
                    </div>
                    {account.password2 && (
                      <div className="text-slate-400 truncate" title={account.password2}>
                        MK2: {account.password2}
                      </div>
                    )}
                  </td>

                  {/* Thông tin */}
                  <td className="text-sm min-w-40">
                    {account.phone && (
                      <div className="text-slate-300 truncate" title={account.phone}>
                        SĐT: {account.phone}
                      </div>
                    )}
                    {account.email && (
                      <div className="text-slate-400 truncate" title={account.email}>
                        Email: {account.email}
                      </div>
                    )}
                    {account.cccd && (
                      <div className="text-slate-400 truncate" title={account.cccd}>
                        CCCD: {account.cccd}
                      </div>
                    )}
                    {!account.phone && !account.email && !account.cccd && (
                      <span className="text-slate-600">-</span>
                    )}
                  </td>

                  {/* Giá gốc */}
                  <td>
                    {account.originalPrice > 0 ? (
                      <span className="text-sm text-slate-300">
                        {account.originalPrice.toLocaleString('vi-VN')}đ
                      </span>
                    ) : (
                      <span className="text-slate-600">-</span>
                    )}
                  </td>

                  {/* % Giảm giá */}
                  <td>
                    <div className="flex flex-col gap-1">
                      {account.adminDiscountPercent > 0 && (
                        <span className="text-xs bg-blue-500/20 text-blue-400 px-2 py-0.5 rounded inline-block w-fit">
                          Admin: {account.adminDiscountPercent}%
                        </span>
                      )}
                      {account.promotionName && (
                        <span className="text-xs bg-blue-500/20 text-blue-400 px-2 py-0.5 rounded inline-block w-fit" title={account.promotionName}>
                          KM: {account.discountPercent || 0}%
                        </span>
                      )}
                      {!account.adminDiscountPercent && !account.promotionName && (
                        <span className="text-slate-600">-</span>
                      )}
                    </div>
                  </td>

                  {/* Giá bán */}
                  <td>
                    <span className="font-semibold text-cyan-400 text-sm">
                      {account.price?.toLocaleString('vi-VN')}đ
                    </span>
                  </td>

                  {/* Hot */}
                  <td>
                    <button
                      onClick={() => toggleHotMutation.mutate(account._id)}
                      disabled={toggleHotMutation.isPending}
                      className={`p-2 rounded-lg transition-all ${
                        account.isHot
                          ? 'text-yellow-400 hover:bg-yellow-400/10'
                          : 'text-slate-600 hover:text-yellow-400 hover:bg-yellow-400/10'
                      }`}
                      title={account.isHot ? 'Bỏ Hot' : 'Đánh dấu Hot'}
                    >
                      <FiStar className={account.isHot ? 'fill-current' : ''} />
                    </button>
                  </td>

                  {/* Hàng đợi */}
                  <td className="text-sm min-w-32">
                    {account.teamValue && (
                      <div className="text-slate-300 truncate" title={account.teamValue}>
                        DH: {account.teamValue}
                      </div>
                    )}
                    {account.bp && (
                      <div className="text-slate-400 truncate" title={account.bp}>
                        BP: {account.bp}
                      </div>
                    )}
                    {!account.teamValue && !account.bp && (
                      <span className="text-slate-600">-</span>
                    )}
                  </td>

                  {/* Mô tả */}
                  <td className="text-sm text-slate-400 max-w-48">
                    {account.description ? (
                      <span className="line-clamp-2" title={account.description}>
                        {account.description}
                      </span>
                    ) : (
                      <span className="text-slate-600">-</span>
                    )}
                  </td>

                  {/* Trạng thái */}
                  <td>
                    <span className={`badge ${getStatusBadge(account.status).class}`}>
                      {getStatusBadge(account.status).text}
                    </span>
                  </td>

                  {/* Người mua (chỉ hiện ở tab "Đã bán") */}
                  {activeTab === 'sold' && (
                    <td className="text-sm min-w-32">
                      {account.soldTo ? (
                        <>
                          <div className="text-slate-200 truncate" title={account.soldTo.username}>
                            {account.soldTo.username}
                          </div>
                          <div className="text-xs text-slate-500 truncate" title={account.soldTo.fullName}>
                            {account.soldTo.fullName || '-'}
                          </div>
                        </>
                      ) : (
                        <span className="text-slate-600">Không rõ</span>
                      )}
                    </td>
                  )}

                  {/* Ngày bán (chỉ hiện ở tab "Đã bán") */}
                  {activeTab === 'sold' && (
                    <td className="text-slate-400 text-sm whitespace-nowrap">
                      {account.soldAt
                        ? format(new Date(account.soldAt), 'dd/MM/yyyy HH:mm', { locale: vi })
                        : '-'}
                    </td>
                  )}

                  {/* Kiểm tra đăng nhập */}
                  <td className="text-sm whitespace-nowrap">
                    <span
                      className={`badge ${getVerificationBadge(account.verificationStatus).class}`}
                      title={account.verificationNote || ''}
                    >
                      {getVerificationBadge(account.verificationStatus).text}
                    </span>
                    {account.lastVerifiedAt && (
                      <div className="text-[10px] text-slate-500 mt-1">
                        {format(new Date(account.lastVerifiedAt), 'dd/MM HH:mm', { locale: vi })}
                      </div>
                    )}
                  </td>

                  {/* Thao tác */}
                  <td>
                    <div className="flex gap-1">
                      <button
                        onClick={() => verifyMutation.mutate(account._id)}
                        disabled={verifyMutation.isPending || manualVerifyMutation.isPending}
                        className="p-2 hover:bg-emerald-500/20 text-emerald-400 rounded-lg transition-all disabled:opacity-40"
                        title="Kiểm tra đăng nhập (báo Telegram)"
                      >
                        <FiShield />
                      </button>
                      <Link
                        to={`/accounts/edit/${account._id}`}
                        className="p-2 hover:bg-cyan-500/20 text-cyan-400 rounded-lg transition-all"
                        title="Sửa"
                      >
                        <FiEdit2 />
                      </Link>
                      <button
                        onClick={() => handleDelete(account._id)}
                        className="p-2 hover:bg-red-500/20 text-red-400 rounded-lg transition-all"
                        title="Xóa"
                      >
                        <FiTrash2 />
                      </button>
                    </div>
                  </td>
                </tr>
              ))
            ) : (
              <tr>
                <td colSpan={activeTab === 'sold' ? 19 : 17} className="text-center text-slate-400 py-8">
                  Chưa có tài khoản nào
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {/* Pagination info */}
      {accountsData?.pagination && accountsData.pagination.total > 0 && (
        <div className="flex items-center justify-between gap-4 pt-2">
          {/* Info */}
          <div className="text-slate-400 text-sm">
            Hiển thị {((page - 1) * limit) + 1} - {Math.min(page * limit, accountsData.pagination.total)} trong tổng số {accountsData.pagination.total} tài khoản
          </div>

          {/* Pagination Controls */}
          {accountsData.pagination.pages > 1 && (
            <div className="flex items-center gap-2">
              {/* Previous */}
              <button
                onClick={() => setPage(p => Math.max(1, p - 1))}
                disabled={page === 1}
                className="px-3 py-2 rounded-lg bg-slate-800 text-slate-300 hover:bg-slate-700 disabled:opacity-40 disabled:cursor-not-allowed transition-all text-sm"
              >
                Trước
              </button>

              {/* Page Numbers */}
              <div className="flex items-center gap-1">
                {(() => {
                  const totalPages = accountsData.pagination.pages;
                  const current = page;
                  const pages = [];

                  // Always show first page
                  pages.push(1);

                  // Calculate range around current page
                  let start = Math.max(2, current - 1);
                  let end = Math.min(totalPages - 1, current + 1);

                  // Add ellipsis after first page if needed
                  if (start > 2) {
                    pages.push('...');
                  }

                  // Add pages around current
                  for (let i = start; i <= end; i++) {
                    pages.push(i);
                  }

                  // Add ellipsis before last page if needed
                  if (end < totalPages - 1) {
                    pages.push('...');
                  }

                  // Always show last page if more than 1 page
                  if (totalPages > 1) {
                    pages.push(totalPages);
                  }

                  return pages.map((p, i) => {
                    if (p === '...') {
                      return (
                        <span key={`ellipsis-${i}`} className="px-2 text-slate-500">
                          ...
                        </span>
                      );
                    }
                    return (
                      <button
                        key={p}
                        onClick={() => setPage(p)}
                        className={`min-w-10 px-3 py-2 rounded-lg text-sm font-medium transition-all ${
                          p === current
                            ? 'bg-cyan-500 text-white'
                            : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                        }`}
                      >
                        {p}
                      </button>
                    );
                  });
                })()}
              </div>

              {/* Next */}
              <button
                onClick={() => setPage(p => Math.min(accountsData.pagination.pages, p + 1))}
                disabled={page === accountsData.pagination.pages}
                className="px-3 py-2 rounded-lg bg-slate-800 text-slate-300 hover:bg-slate-700 disabled:opacity-40 disabled:cursor-not-allowed transition-all text-sm"
              >
                Sau
              </button>
            </div>
          )}
        </div>
      )}

      {/* Modal xác nhận thủ công khi tự động gặp CAPTCHA/OTP/lỗi */}
      {manualModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className="w-full max-w-md rounded-xl bg-slate-900 border border-slate-700 p-6 shadow-2xl">
            <div className="flex items-start justify-between gap-3 mb-4">
              <div>
                <h3 className="text-lg font-semibold text-slate-100">
                  Xác nhận đăng nhập thủ công
                </h3>
                <p className="text-sm text-slate-400 mt-1">
                  {manualModal.account?.code || 'Tài khoản'} — {manualModal.account?.title || ''}
                </p>
              </div>
              <button
                onClick={() => { setManualModal(null); setManualNote(''); }}
                className="p-1 text-slate-400 hover:text-slate-200 rounded"
                title="Đóng"
              >
                <FiX />
              </button>
            </div>

            {manualModal.account?.verificationNote && (
              <div className="mb-4 rounded-lg bg-amber-500/10 border border-amber-500/30 p-3 text-xs text-amber-300">
                {manualModal.account.verificationNote}
              </div>
            )}

            <label className="block text-sm text-slate-300 mb-1">Ghi chú (tuỳ chọn)</label>
            <textarea
              rows={3}
              value={manualNote}
              onChange={(e) => setManualNote(e.target.value)}
              placeholder="Ví dụ: đã xác minh tay, đăng nhập được / sai mật khẩu..."
              className="w-full rounded-lg bg-slate-800 border border-slate-700 text-slate-100 px-3 py-2 text-sm focus:outline-none focus:border-cyan-500"
            />

            <div className="flex gap-2 mt-5">
              <button
                onClick={() => manualVerifyMutation.mutate({
                  id: manualModal.id,
                  outcome: 'ok',
                  note: manualNote,
                })}
                disabled={manualVerifyMutation.isPending}
                className="flex-1 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-medium text-sm disabled:opacity-50"
              >
                Đăng nhập được
              </button>
              <button
                onClick={() => manualVerifyMutation.mutate({
                  id: manualModal.id,
                  outcome: 'failed',
                  note: manualNote,
                })}
                disabled={manualVerifyMutation.isPending}
                className="flex-1 px-4 py-2 rounded-lg bg-red-600 hover:bg-red-500 text-white font-medium text-sm disabled:opacity-50"
              >
                Thất bại
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Image gallery modal */}
      {gallery.urls.length > 0 && (
        <ImageGalleryModal
          urls={gallery.urls}
          startIndex={gallery.index}
          onClose={() => setGallery({ urls: [], index: 0 })}
        />
      )}
    </div>
  );
}
