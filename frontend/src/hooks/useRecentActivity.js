import { useEffect, useState } from 'react';
import api from '../utils/api';

const REFRESH_MS = 60 * 1000;

// Lấy hoạt động gần đây (nạp tiền + mua tài khoản FCO) cho DepositTicker.
// Endpoint công khai nên chạy được cả khi chưa đăng nhập.
export function useRecentActivity() {
  const [items, setItems] = useState([]);

  useEffect(() => {
    let cancelled = false;

    const load = async () => {
      try {
        const res = await api.get('/activity/recent');
        const list = Array.isArray(res.data?.items) ? res.data.items : [];
        if (!cancelled && list.length > 0) setItems(list);
      } catch (_) {
        // Giữ dữ liệu lần trước để dải thông báo không bị trống khi mất mạng.
      }
    };

    load();
    const timer = setInterval(load, REFRESH_MS);
    const onVisibility = () => {
      if (!document.hidden) load();
    };
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      cancelled = true;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);

  return items;
}
