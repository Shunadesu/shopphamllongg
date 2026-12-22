/**
 * Chặn mở DevTools ở frontend (chỉ bật ở production).
 *
 * - Chặn phím tắt: F12, Ctrl/⌘ + Shift + I/J/C, Ctrl/⌘ + U (xem source).
 * - Chặn menu chuột phải "Inspect".
 * - Phát hiện DevTools đang mở (kích thước viewport chênh lệch) và dừng
 *   trang bằng `debugger;` để cửa sổ DevTools hiện "Paused in debugger".
 *
 * Lưu ý: đây là lớp chống "mở nhầm", không phải bảo mật tuyệt đối — người
 * dùng vẫn có thể tắt JS, dùng extension hoặc DevTools rời. Không bao giờ
 * chạy ở DEV vì sẽ phá workflow phát triển.
 */

const BLOCKED_KEYS = new Set(['F12']);

const isDevToolsShortcut = (event) => {
  const key = (event.key || '').toLowerCase();
  const mod = event.metaKey || event.ctrlKey;

  // F12
  if (BLOCKED_KEYS.has(event.key)) return true;

  // Ctrl/⌘ + Shift + I / J / C
  if (mod && event.shiftKey && ['i', 'j', 'c'].includes(key)) return true;

  // Ctrl/⌘ + U (view-source)
  if (mod && key === 'u') return true;

  return false;
};

const isDevToolsOpen = () => {
  const widthGap = window.outerWidth - window.innerWidth;
  const heightGap = window.outerHeight - window.innerHeight;

  // Ngưỡng rộng tay để không báo nhầm khi thanh địa chỉ / bookmark bar
  // của trình duyệt thay đổi kích thước.
  if (widthGap > 160 || heightGap > 160) return true;

  // DevTools docked bên phải thường làm viewport hẹp bất thường.
  if (window.innerWidth < 700 && window.outerWidth > 900) return true;

  return false;
};

let debuggerLoopId = null;

const startDebuggerLoop = () => {
  if (debuggerLoopId !== null) return;

  // Dùng setTimeout thay vì setInterval để mỗi lần `debugger;` dừng lại,
  // không dồn hàng đợi callback khi người dùng bấm Resume.
  const tick = () => {
    // eslint-disable-next-line no-debugger
    debugger;
    debuggerLoopId = window.setTimeout(tick, 600);
  };
  tick();
};

const stopDebuggerLoop = () => {
  if (debuggerLoopId === null) return;
  window.clearTimeout(debuggerLoopId);
  debuggerLoopId = null;
};

export function initDevToolsGuard() {
  if (typeof window === 'undefined') return () => {};
  if (import.meta.env.DEV) return () => {};

  const onKeyDown = (event) => {
    if (!isDevToolsShortcut(event)) return;
    event.preventDefault();
    event.stopPropagation();
  };

  const onContextMenu = (event) => {
    event.preventDefault();
  };

  const checkDevTools = () => {
    // Khi DevTools mở, `debugger;` sẽ pause đúng tại đây.
    if (isDevToolsOpen()) {
      startDebuggerLoop();
    } else {
      stopDebuggerLoop();
    }
  };

  document.addEventListener('keydown', onKeyDown, true);
  document.addEventListener('contextmenu', onContextMenu, true);

  const intervalId = window.setInterval(checkDevTools, 1200);
  checkDevTools();

  return () => {
    document.removeEventListener('keydown', onKeyDown, true);
    document.removeEventListener('contextmenu', onContextMenu, true);
    window.clearInterval(intervalId);
    stopDebuggerLoop();
  };
}
