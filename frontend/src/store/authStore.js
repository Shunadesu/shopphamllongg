import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { onAuthError } from '../utils/authEvents';

export const useAuthStore = create(
  persist(
    (set, get) => ({
      user: null,
      token: null,
      isAuthenticated: false,

      login: async (user, token) => {
        localStorage.setItem('token', token);
        set({ user, token, isAuthenticated: true });

        // Nếu khách bấm "Mua ngay" trước khi đăng nhập, quay lại đúng trang
        // tài khoản và tự mở hộp thoại xác nhận mua (AccountDetail đọc ?buy=1).
        const buyNowAccount = sessionStorage.getItem('buyNowAccount');
        if (buyNowAccount) {
          try {
            const account = JSON.parse(buyNowAccount);
            const accountId = account.accountId || account._id;
            sessionStorage.removeItem('buyNowAccount');
            if (accountId) {
              // replace thay vì assign: không thêm entry lịch sử cho trang trung gian.
              window.location.replace(`/account/${accountId}?buy=1`);
            }
          } catch (error) {
            console.error('Failed to restore buy now account:', error);
          }
        }
      },

      logout: () => {
        localStorage.removeItem('token');
        set({ user: null, token: null, isAuthenticated: false });
      },

      updateUser: (user) => {
        set({ user });
      },

      updateBalance: (newBalance) => {
        const { user } = get();
        if (user) {
          set({ user: { ...user, balance: newBalance } });
        }
      },
    }),
    {
      name: 'auth-storage',
    }
  )
);

// Lắng nghe auth error từ utils/api.js (response interceptor 401).
// Khi nhận 401, gọi lại action `logout()` đã có sẵn để đảm bảo state + localStorage
// được dọn sạch và ProtectedRoute tự mở AuthDrawer.
let _authErrorListenerRegistered = false;
const registerAuthErrorListener = () => {
  if (_authErrorListenerRegistered) return;
  _authErrorListenerRegistered = true;
  onAuthError(() => {
    const state = useAuthStore.getState();
    if (state.isAuthenticated) {
      state.logout();
    }
  });
};
registerAuthErrorListener();
