import axios from 'axios';
import toast from 'react-hot-toast';
import { emitAuthError } from './authEvents';
import { getAccessToken, getRefreshToken, getDeviceId, setTokens, clearTokens } from './authTokens';

// Use relative path for proxy in dev, or full URL for production
const isDev = import.meta.env.DEV;
const baseURL = isDev ? '/api' : 'https://phamlongfco.online/api';
// Image Base URL - sử dụng proxy trong dev, full URL trong production
const imageBaseURL = isDev ? '' : 'https://phamlongfco.online';

// Helper function để lấy full image URL
export const getImageUrl = (path) => {
  if (!path) return '';
  if (path.startsWith('http://') || path.startsWith('https://')) return path;
  return `${imageBaseURL}${path}`;
};

// Generate responsive image srcSet string
// widths: array of widths in pixels (e.g. [320, 640, 960])
//
// Server (server/routes/media.js) resize ảnh theo query `?w=<width>` và
// trả về WebP. Chỉ áp dụng cho ảnh nằm trong /uploads (ảnh admin upload)
// — ảnh từ domain ngoài (youtube, CDN khác...) không đi qua server này
// nên giữ nguyên URL, tránh gắn query lạ làm hỏng cache phía bên ngoài.
export const getResponsiveImageUrl = (path, widths = [320, 640, 960]) => {
  if (!path) return '';
  const base = getImageUrl(path);
  if (!base) return '';

  // Chỉ resize được ảnh do server phục vụ.
  const isLocal = path.startsWith('/uploads/') || path.includes('/uploads/');
  if (!isLocal) return base;

  // Giữ nguyên query string sẵn có (vd. ?t=123) thay vì ghi đè.
  const separator = base.includes('?') ? '&' : '?';
  return widths.map((w) => `${base}${separator}w=${w} ${w}w`).join(', ');
};

// Export imageBaseURL để sử dụng ở nơi khác
export { imageBaseURL };

const api = axios.create({
  baseURL,
  headers: {
    'Content-Type': 'application/json',
  },
  withCredentials: true,
});

// Add token and guest ID to requests
api.interceptors.request.use(
  (config) => {
    if (import.meta.env.DEV) {
      console.log(`[API Request] ${config.method?.toUpperCase()} ${config.baseURL}${config.url}`);
    }
    const token = getAccessToken();
    const isAuthRequest = config.url?.includes('/auth/login') || config.url?.includes('/auth/register');
    config.headers['X-Device-Id'] = getDeviceId();

    // Skip protected endpoints when there's no token to avoid noisy 401s in DevTools
    if (!token && !isAuthRequest) {
      const protectedPrefixes = [
        '/orders',
        '/deposits',
        '/user/profile',
        '/user',
      ];
      const url = config.url || '';
      if (protectedPrefixes.some((prefix) => url === prefix || url.startsWith(prefix + '/') || url.startsWith(prefix + '?'))) {
        if (import.meta.env.DEV) {
          console.log(`[API Skipped] No token, skipping ${config.method?.toUpperCase()} ${url}`);
        }
        return Promise.reject({
          __skipped: true,
          message: 'Skipped: no auth token',
          config,
        });
      }
    }
    
    if (token) {
      config.headers.Authorization = `Bearer ${token}`;
    }
    
    return config;
  },
  (error) => {
    return Promise.reject(error);
  }
);

// Handle response errors —refresh access token khi hết hạn, logout khi không thể xoay vòng.
const LOGOUT_COOLDOWN_MS = 5000;
const LOGOUT_KEY = '_authLogoutAt';

// Single-flight refresh: nhiều request 401 đồng thời chỉ gọi /auth/refresh 1 lần.
let _refreshPromise = null;

function tryRefreshSession() {
  const refreshToken = getRefreshToken();
  if (!refreshToken) return Promise.resolve(false);

  if (!_refreshPromise) {
    _refreshPromise = api
      .post('/auth/refresh', { refreshToken, deviceId: getDeviceId() }, { __isRefreshCall: true })
      .then((res) => {
        setTokens({ token: res.data.token, refreshToken: res.data.refreshToken });
        return true;
      })
      .catch(() => false)
      .finally(() => {
        _refreshPromise = null;
      });
  }
  return _refreshPromise;
}

function forceLogout(message) {
  const now = Date.now();
  const lastAt = parseInt(localStorage.getItem(LOGOUT_KEY) || '0', 10);
  if (now - lastAt > LOGOUT_COOLDOWN_MS) {
    localStorage.setItem(LOGOUT_KEY, String(now));
    emitAuthError(); // → authStore.logout() thông qua authEvents bus
    toast.error(message);
  }
  clearTokens();
}

api.interceptors.response.use(
  (response) => response,
  async (error) => {
    if (error.response?.status === 401) {
      const url = error.config?.url || '';

      // Không tự logout khi 401 đến từ endpoint auth công khai.
      if (url.includes('/auth/login') || url.includes('/auth/register') || error.config?.__isRefreshCall) {
        return Promise.reject(error);
      }

      if (!error.config?.__retryAfterRefresh && (await tryRefreshSession())) {
        return api({ ...error.config, __retryAfterRefresh: true });
      }

      forceLogout('Phiên đăng nhập đã hết hạn, vui lòng đăng nhập lại');
    }
    return Promise.reject(error);
  }
);

export default api;
