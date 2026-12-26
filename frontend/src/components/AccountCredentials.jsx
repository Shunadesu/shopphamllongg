import { useCallback, useEffect, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { FiLock, FiCopy, FiEye, FiEyeOff } from 'react-icons/fi';
import api from '../utils/api';

const MASK = '••••••••••••';

/**
 * Vùng hiển thị credentials của 1 tài khoản đã mua.
 * - Không nhận plaintext từ props/store: chỉ gọi API giải mã khi bấm "Hiện" hoặc "Copy".
 * - Chặn bôi xanh / kéo chuột / Ctrl+C / menu Copy; chỉ cho copy qua nút.
 * - Xóa credentials khỏi RAM khi rời trang hoặc chuyển tab trình duyệt.
 */
export default function CredentialsPanel({ orderId, accountId, hasCredentials, additionalInfo }) {
  const [creds, setCreds] = useState(null);
  const [loading, setLoading] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [showPassword2, setShowPassword2] = useState(false);
  const containerRef = useRef(null);

  const clearCredentials = useCallback(() => {
    setCreds(null);
    setShowPassword(false);
    setShowPassword2(false);
  }, []);

  useEffect(() => {
    window.addEventListener('blur', clearCredentials);
    const onVisibility = () => {
      if (document.hidden) clearCredentials();
    };
    document.addEventListener('visibilitychange', onVisibility);

    // Chặn Ctrl+C / menu Copy trên toàn màn hình khi đang có panel credentials.
    const onCopy = (e) => e.preventDefault();
    document.addEventListener('copy', onCopy);

    return () => {
      window.removeEventListener('blur', clearCredentials);
      document.removeEventListener('visibilitychange', onVisibility);
      document.removeEventListener('copy', onCopy);
      clearCredentials();
    };
  }, [clearCredentials]);

  const blockNativeCopy = (e) => e.preventDefault();

  const fetchCredential = useCallback(async (action) => {
    const { data } = await api.post(
      `/orders/${orderId}/accounts/${accountId}/credential`,
      { action }
    );
    if (data.isNewIp) {
      toast('Phát hiện IP mới khi đọc thông tin tài khoản — đã gửi cảnh báo đến admin.', {
        icon: '⚠️',
      });
    }
    return data;
  }, [orderId, accountId]);

  const handleToggleReveal = async () => {
    if (creds) {
      clearCredentials();
      return;
    }
    setLoading(true);
    try {
      const data = await fetchCredential('reveal');
      setCreds({
        username: data.username || '',
        password: data.password || '',
        password2: data.password2 || '',
      });
    } catch (err) {
      toast.error(err.response?.data?.message || 'Không thể lấy thông tin tài khoản');
    } finally {
      setLoading(false);
    }
  };

  const handleCopy = async (field, label) => {
    setLoading(true);
    try {
      // Luôn gọi API với action=copy để audit từng lượt copy, dù đã mở hiển thị.
      const data = await fetchCredential('copy');
      const value = data[field];
      if (!value) {
        toast.error(`Không có ${label} để copy`);
        return;
      }
      await navigator.clipboard.writeText(value);
      toast.success(`Đã copy ${label}`);
    } catch (err) {
      if (!err.response) toast.error('Không thể copy, vui lòng thử lại');
      else toast.error(err.response?.data?.message || 'Không thể copy');
    } finally {
      setLoading(false);
    }
  };

  if (!hasCredentials) return null;

  return (
    <div
      ref={containerRef}
      className="credential-protected rounded-xl bg-slate-100 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 p-4 space-y-3 select-none"
      style={{ userSelect: 'none', WebkitUserSelect: 'none', MozUserSelect: 'none' }}
      onCopy={blockNativeCopy}
      onCut={blockNativeCopy}
      onDragStart={blockNativeCopy}
      onSelectStart={blockNativeCopy}
      onContextMenu={blockNativeCopy}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-2 text-green-400 text-sm font-bold">
          <FiLock className="w-4 w-4" /> Thông tin tài khoản
        </span>
        <button
          type="button"
          onClick={handleToggleReveal}
          disabled={loading}
          className="flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-lg bg-slate-200 dark:bg-slate-700 hover:bg-slate-300 dark:hover:bg-slate-600 transition disabled:opacity-50"
        >
          {creds ? <FiEyeOff className="w-3.5 h-3.5" /> : <FiEye className="w-3.5 h-3.5" />}
          {loading ? 'Đang xử lý...' : creds ? 'Ẩn thông tin' : 'Hiện thông tin'}
        </button>
      </div>

      {creds && (
        <>
          <ProtectedCredentialRow
            label="Tài khoản"
            value={creds.username}
            visible
            canReveal={false}
            onCopy={() => handleCopy('username', 'tài khoản')}
            disabled={loading}
          />
          <ProtectedCredentialRow
            label="Mật khẩu"
            value={creds.password}
            visible={showPassword}
            canReveal
            onReveal={() => setShowPassword((v) => !v)}
            onCopy={() => handleCopy('password', 'mật khẩu')}
            disabled={loading}
          />
          {creds.password2 && (
            <ProtectedCredentialRow
              label="Mật khẩu 2"
              value={creds.password2}
              visible={showPassword2}
              canReveal
              onReveal={() => setShowPassword2((v) => !v)}
              onCopy={() => handleCopy('password2', 'mật khẩu 2')}
              disabled={loading}
            />
          )}
        </>
      )}

      {additionalInfo && (
        <div>
          <p className="text-slate-500 dark:text-slate-500 text-xs mb-1 font-medium">Thông tin thêm</p>
          <p className="text-slate-700 dark:text-slate-300 text-sm whitespace-pre-line bg-slate-50 dark:bg-slate-900/50 rounded-lg p-3 border border-slate-200 dark:border-slate-700 select-none">
            {additionalInfo}
          </p>
        </div>
      )}

      
    </div>
  );
}

function ProtectedCredentialRow({ label, value, visible, canReveal, onReveal, onCopy, disabled }) {
  return (
    <div>
      <p className="text-slate-500 dark:text-slate-500 text-xs mb-1 font-medium">{label}</p>
      <div className="flex items-center gap-2">
        <div
          className="input-field flex-1 !py-2.5 !px-3 text-sm truncate select-none"
          style={{ userSelect: 'none', WebkitUserSelect: 'none' }}
        >
          {visible ? value || '—' : MASK}
        </div>
        {canReveal && (
          <button
            type="button"
            onClick={onReveal}
            disabled={disabled}
            className="p-2.5 bg-slate-200 dark:bg-slate-700 hover:bg-slate-300 dark:hover:bg-slate-600 rounded-lg transition shrink-0"
            title={visible ? 'Ẩn' : 'Hiện'}
          >
            {visible ? (
              <FiEyeOff className="w-4 h-4 text-slate-700 dark:text-slate-300" />
            ) : (
              <FiEye className="w-4 h-4 text-slate-700 dark:text-slate-300" />
            )}
          </button>
        )}
        <button
          type="button"
          onClick={onCopy}
          disabled={disabled}
          className="p-2.5 bg-primary hover:bg-primary-dark rounded-lg transition shrink-0 disabled:opacity-50"
          title="Copy"
        >
          <FiCopy className="w-4 h-4 text-white" />
        </button>
      </div>
    </div>
  );
}
