import { useEffect, useCallback } from 'react';
import { useAccountListStore, accountListParamsKey } from '../store/data/accountListStore';
import { useAccountDetailStore } from '../store/data/accountDetailStore';

export function useAccountList(params = {}) {
  // Tính key từ TOÀN BỘ params mỗi render: tránh sót tham số trong dependency
  // array (trước đây thiếu sortBy/subcategory nên đổi sắp xếp không gọi lại API).
  const key = accountListParamsKey(params);
  const entry = useAccountListStore((s) => s.byFilter[key]);
  const loading = useAccountListStore((s) => s.loading[key]);
  const loadingMore = useAccountListStore((s) => s.loadingMore[key]);

  useEffect(() => {
    if (!entry || useAccountListStore.getState().isStale(key)) {
      useAccountListStore.getState().fetchAccounts(params).catch(() => {});
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  // Helper: fetch a specific page using the same filter params but different page
  const setPage = useCallback((page) => {
    const mergedParams = { ...params, page };
    useAccountListStore.getState().fetchAccounts(mergedParams, true).catch(() => {});
  }, [params]);

  // Tải trang tiếp theo (server-side) và ghi thêm vào danh sách hiện tại.
  const loadMore = useCallback(() => {
    useAccountListStore.getState().fetchMore(params).catch(() => {});
  }, [params]);

  return {
    data: entry?.data || null,
    accounts: entry?.accounts || [],
    pagination: entry?.pagination || null,
    loading: !!loading,
    loadingMore: !!loadingMore,
    refresh: () => useAccountListStore.getState().fetchAccounts(params, true),
    setPage,
    loadMore,
  };
}

export function useAccountDetail(id) {
  const entry = useAccountDetailStore((s) => s.byId[id]);
  const loading = useAccountDetailStore((s) => s.loading[id]);

  useEffect(() => {
    if (!id) return;
    if (!entry || useAccountDetailStore.getState().isStale(id)) {
      useAccountDetailStore.getState().fetchAccount(id).catch(() => {});
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  return {
    data: entry?.account || null,
    loading: !!loading,
    refresh: () => useAccountDetailStore.getState().fetchAccount(id, true),
    invalidate: () => useAccountDetailStore.getState().invalidate(id),
  };
}
