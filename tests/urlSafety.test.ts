import { describe, expect, it } from 'vitest';
import { assertSafePublicHttpUrl, isBlockedHostname, isSafePublicHttpUrl } from '../utils/urlSafety';

describe('URL safety guard (SSRF protection)', () => {
  it('blocks localhost, private networks, metadata hosts and unsafe schemes', () => {
    const blocked = [
      'http://localhost/feed',
      'http://localhost.localdomain/',
      'http://app.localhost/',
      'http://router/',
      'http://metadata.google.internal/computeMetadata/v1/',
      'http://service.internal/',
      'http://nas.local/',
      'http://printer.lan/',
      'http://intranet.corp/',
      'http://127.0.0.1:8080/page',
      'http://10.0.0.8/page',
      'http://172.16.1.1/page',
      'http://172.31.255.255/page',
      'http://192.168.1.1/page',
      'http://169.254.169.254/latest/meta-data/',
      'http://100.64.0.1/',
      'http://0.0.0.0/',
      'http://224.0.0.1/',
      'http://[::1]/',
      'http://[::ffff:127.0.0.1]/',
      'http://[fc00::1]/',
      'http://[fe80::1]/',
      'http://[ff02::1]/',
      'http://[64:ff9b::7f00:1]/',
      'http://user:pass@example.com/feed',
      'ftp://example.com/feed',
      'javascript:alert(1)',
      'file:///etc/passwd',
    ];
    for (const url of blocked) {
      expect(isSafePublicHttpUrl(url), url).toBe(false);
    }
  });

  it('allows public http/https hosts, public IPs and reserved .test hostnames', () => {
    const allowed = [
      'https://example.com/article',
      'http://webmemory.test:4312/feed.xml',
      'https://8.8.8.8/',
      'https://[2606:4700:4700::1111]/',
    ];
    for (const url of allowed) {
      expect(isSafePublicHttpUrl(url), url).toBe(true);
    }
    expect(isBlockedHostname('EXAMPLE.com.')).toBe(false);
    expect(isBlockedHostname('metadata')).toBe(true);
  });

  it('throws user-facing messages for unsupported schemes and private hosts', () => {
    expect(() => assertSafePublicHttpUrl('ftp://example.com')).toThrow('只支持抓取 http/https 网页地址。');
    expect(() => assertSafePublicHttpUrl('http://localhost:3000')).toThrow('仅支持访问公网网页地址');
    expect(() => assertSafePublicHttpUrl('https://example.com/feed')).not.toThrow();
  });
});
