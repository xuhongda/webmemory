import { isSupportedWebUrl } from './url';

const BLOCKED_HOST_SUFFIXES = [
  '.localhost',
  '.local',
  '.internal',
  '.localdomain',
  '.home.arpa',
  '.lan',
  '.intranet',
  '.corp',
  '.private',
];

const BLOCKED_HOST_EXACT = new Set(['localhost', 'localhost.localdomain', 'ip6-localhost', 'ip6-loopback', 'metadata']);

function parseIpv4(host: string): number[] | null {
  const match = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!match) return null;
  const parts = match.slice(1).map(Number);
  if (parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return null;
  return parts;
}

function isBlockedIpv4(parts: number[]): boolean {
  const [a, b, c] = parts as [number, number, number, number];
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return true;
  if (a === 192 && b === 88 && c === 99) return true;
  if (a === 198 && (b === 18 || b === 19)) return true;
  if (a === 198 && b === 51 && c === 100) return true;
  if (a === 203 && b === 0 && c === 113) return true;
  if (a >= 224) return true;
  return false;
}

function isBlockedIpv6(host: string): boolean {
  const bare = host.toLowerCase();
  if (bare === '::' || bare === '::1' || bare === '0:0:0:0:0:0:0:1') return true;
  const mappedDotted = bare.match(/^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/);
  if (mappedDotted) {
    const parsed = parseIpv4(mappedDotted[1]!);
    return parsed ? isBlockedIpv4(parsed) : true;
  }
  const mappedHex = bare.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
  if (mappedHex) {
    const high = parseInt(mappedHex[1]!, 16);
    const low = parseInt(mappedHex[2]!, 16);
    return isBlockedIpv4([(high >> 8) & 255, high & 255, (low >> 8) & 255, low & 255]);
  }
  if (/^f[cd]/.test(bare)) return true;
  if (/^fe[89ab]/.test(bare)) return true;
  if (/^ff/.test(bare)) return true;
  if (bare.startsWith('2001:db8:') || bare.startsWith('64:ff9b:')) return true;
  return false;
}

export function isBlockedHostname(hostname: string): boolean {
  const host = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (!host) return true;
  if (BLOCKED_HOST_EXACT.has(host)) return true;
  if (BLOCKED_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix))) return true;

  const ipv4 = parseIpv4(host);
  if (ipv4) return isBlockedIpv4(ipv4);

  if (host.includes(':')) return isBlockedIpv6(host);

  // 单段主机名往往是内网别名（如 router、nas、metadata），一律拦截。
  if (!host.includes('.')) return true;
  return false;
}

export function isSafePublicHttpUrl(rawUrl: string): boolean {
  if (!isSupportedWebUrl(rawUrl)) return false;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    if (parsed.username || parsed.password) return false;
    return !isBlockedHostname(parsed.hostname);
  } catch {
    return false;
  }
}

export function assertSafePublicHttpUrl(rawUrl: string): void {
  if (!isSupportedWebUrl(rawUrl)) {
    throw new Error('只支持抓取 http/https 网页地址。');
  }
  if (!isSafePublicHttpUrl(rawUrl)) {
    throw new Error('出于安全考虑，仅支持访问公网网页地址，已拦截本地或内网地址。');
  }
}
