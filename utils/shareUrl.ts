import { isSupportedWebUrl } from './url';
import { isBlockedHostname } from './urlSafety';

/**
 * 二维码在字节模式 + M 级纠错下理论上能装约 2300 个字符，但容量接近上限时模块数会超过 110，
 * 屏幕上的码会密集到手机很难对焦。分享入口因此按更保守的字节上限判断。
 */
export const SHARE_URL_MAX_BYTES = 700;

/** 只承载统计来源的参数，移除后不影响页面内容，可以安全地从二维码里剃掉。 */
const TRACKING_PARAMS = new Set([
  'fbclid',
  'gclid',
  'dclid',
  'msclkid',
  'twclid',
  'yclid',
  'ttclid',
  'igshid',
  'li_fat_id',
  'mc_cid',
  'mc_eid',
  '_hsenc',
  '_hsmi',
  'vero_id',
  'oly_anon_id',
  'oly_enc_id',
  'spm',
  'scm',
  'vd_source',
  'share_from',
  'share_source',
  'share_medium',
  'share_plat',
  'share_session_id',
  'share_tag',
  'share_token',
]);

const TRACKING_PARAM_PREFIXES = ['utm_', 'pk_', 'mtm_', 'wt_mc', 'wt_zmc'];

export type ShareBlockReason = 'empty' | 'unsupportedProtocol' | 'internalHost' | 'tooLong';

export interface ShareUrlBlocked {
  ok: false;
  original: string;
  reason: ShareBlockReason;
}

export interface ShareUrlReady {
  ok: true;
  original: string;
  /** 实际编码进二维码的地址，默认已移除追踪参数。 */
  url: string;
  removedParams: string[];
}

export type ShareUrlCheck = ShareUrlReady | ShareUrlBlocked;

function isTrackingParam(name: string): boolean {
  const lower = name.toLowerCase();
  if (TRACKING_PARAMS.has(lower)) return true;
  return TRACKING_PARAM_PREFIXES.some((prefix) => lower.startsWith(prefix));
}

function utf8ByteLength(text: string): number {
  try {
    return new TextEncoder().encode(text).length;
  } catch {
    return text.length;
  }
}

/**
 * 移除 query 里的追踪参数。没有可移除的参数时原样返回，避免 URL 序列化改写用户看到的地址。
 */
export function stripTrackingParams(rawUrl: string): { url: string; removedParams: string[] } {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { url: rawUrl, removedParams: [] };
  }

  const names = new Set<string>();
  parsed.searchParams.forEach((_value, name) => names.add(name));

  const removedParams: string[] = [];
  for (const name of names) {
    if (!isTrackingParam(name)) continue;
    parsed.searchParams.delete(name);
    removedParams.push(name);
  }

  if (removedParams.length === 0) return { url: rawUrl, removedParams };
  return { url: parsed.toString(), removedParams };
}

/**
 * 判断一条 URL 能不能做成“扫码在手机上打开”的二维码。
 * 手机上没有本扩展，扫码只会用系统浏览器打开这一页，所以只放行公网 http/https。
 */
export function checkShareUrl(rawUrl: string): ShareUrlCheck {
  const original = typeof rawUrl === 'string' ? rawUrl.trim() : '';
  if (!original) return { ok: false, original: '', reason: 'empty' };
  if (!isSupportedWebUrl(original)) return { ok: false, original, reason: 'unsupportedProtocol' };

  try {
    const parsed = new URL(original);
    if (parsed.username || parsed.password) return { ok: false, original, reason: 'internalHost' };
    if (isBlockedHostname(parsed.hostname)) return { ok: false, original, reason: 'internalHost' };
  } catch {
    return { ok: false, original, reason: 'unsupportedProtocol' };
  }

  const { url, removedParams } = stripTrackingParams(original);
  if (utf8ByteLength(url) > SHARE_URL_MAX_BYTES) return { ok: false, original, reason: 'tooLong' };

  return { ok: true, original, url, removedParams };
}

/**
 * 原始链接本身是否还在可扫范围内：追踪参数被剥掉后可能已经够短，
 * 但用户想切回原始链接时仍需单独判断一次，避免生成一个扫不动的码。
 */
export function fitsQrPayloadForShare(rawUrl: string): boolean {
  return utf8ByteLength(rawUrl.trim()) <= SHARE_URL_MAX_BYTES;
}
