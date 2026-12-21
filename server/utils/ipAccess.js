import { isIP } from 'node:net';

import { normalizeIp } from './clientIp.js';

export const MAX_ALLOWED_IPS = 20;

function cleanCandidate(value) {
  if (value === null || value === undefined) return '';
  return normalizeIp(String(value).trim()).toLowerCase();
}

/**
 * Chuẩn hoá danh sách IP nhập từ admin (textarea hoặc array).
 * Chấp nhận dấu phẩy, dấu chấm phẩy, khoảng trắng và newline.
 *
 * @param {string|string[]} input
 * @returns {{ ips: string[], invalid: string[] }}
 */
export function parseAllowedIps(input) {
  if (!input) return { ips: [], invalid: [] };

  const parts = Array.isArray(input) ? input : [input];
  const candidates = parts
    .flatMap((part) => String(part ?? '').split(/[\s,;]+/))
    .map((part) => part.trim())
    .filter(Boolean);

  const ips = [];
  const invalid = [];

  for (const candidate of candidates) {
    const ip = cleanCandidate(candidate);
    if (!ip || !isIP(ip)) {
      invalid.push(candidate);
      continue;
    }
    if (!ips.includes(ip)) ips.push(ip);
  }

  return { ips, invalid };
}

/**
 * Kiểm tra IP hiện tại có được phép dùng tài khoản admin này không.
 * Danh sách rỗng nghĩa là không giới hạn.
 *
 * @param {Object} user - User document/object có field allowedIps
 * @param {string} ip - IP đã lấy từ getClientIp(req)
 * @returns {{ allowed: boolean, restricted: boolean, ip: string, reason: string }}
 */
export function checkAdminIpAccess(user, ip) {
  const normalizedIp = normalizeIp(ip).toLowerCase();
  const configured = Array.isArray(user?.allowedIps)
    ? user.allowedIps.map(cleanCandidate).filter(Boolean)
    : [];

  const result = {
    allowed: true,
    restricted: configured.length > 0,
    ip: normalizedIp,
    reason: '',
  };

  if (configured.length === 0) return result;

  if (!normalizedIp || !isIP(normalizedIp)) {
    return {
      ...result,
      allowed: false,
      reason: 'Không xác định được IP truy cập; tài khoản admin này đang giới hạn IP.',
    };
  }

  if (!configured.includes(normalizedIp)) {
    return {
      ...result,
      allowed: false,
      reason: `IP ${normalizedIp} không nằm trong danh sách IP được phép của tài khoản admin này.`,
    };
  }

  return result;
}

export function isIpAllowed(user, ip) {
  return checkAdminIpAccess(user, ip).allowed;
}
