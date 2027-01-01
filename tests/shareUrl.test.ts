import { describe, expect, it } from 'vitest';
import { SHARE_URL_MAX_BYTES, checkShareUrl, fitsQrPayloadForShare, stripTrackingParams } from '../utils/shareUrl';
import { QR_QUIET_ZONE_MODULES, computeQrLayout, encodeQrMatrix } from '../utils/shareQr';

describe('share link checks', () => {
  it('keeps ordinary public pages shareable and untouched', () => {
    const result = checkShareUrl('https://example.com/docs/page?id=42&lang=zh');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.url).toBe('https://example.com/docs/page?id=42&lang=zh');
    expect(result.removedParams).toEqual([]);
  });

  it('strips tracking parameters without touching meaningful ones', () => {
    const result = checkShareUrl('https://shop.example.com/item/88?utm_source=weibo&utm_medium=social&id=88&fbclid=abc&spm=a1z.2&color=red');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.url).toBe('https://shop.example.com/item/88?id=88&color=red');
    expect(result.removedParams.sort()).toEqual(['fbclid', 'spm', 'utm_medium', 'utm_source']);
  });

  it('drops the empty query string when every parameter was tracking', () => {
    const { url, removedParams } = stripTrackingParams('https://example.com/post?utm_campaign=x#section-2');
    expect(url).toBe('https://example.com/post#section-2');
    expect(removedParams).toEqual(['utm_campaign']);
  });

  it('preserves the original string when nothing needs stripping', () => {
    const original = 'https://example.com/a';
    expect(stripTrackingParams(original).url).toBe(original);
    const plusSpaced = 'https://example.com/s?q=a+b&page=2';
    expect(stripTrackingParams(plusSpaced).url).toBe(plusSpaced);
  });

  it('rejects browser internal pages and local files', () => {
    for (const url of ['chrome://extensions', 'edge://settings', 'file:///D:/notes.html', 'javascript:alert(1)', 'about:blank', 'ftp://example.com/a']) {
      const result = checkShareUrl(url);
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.reason).toBe('unsupportedProtocol');
    }
  });

  it('rejects local and intranet hosts a phone can never reach', () => {
    for (const url of ['http://localhost:5173/', 'http://127.0.0.1/a', 'http://192.168.1.20:8080/x', 'http://nas/', 'http://10.0.0.5/admin', 'http://metadata.google.internal/computeMetadata/v1/']) {
      const result = checkShareUrl(url);
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.reason).toBe('internalHost');
    }
  });

  it('rejects urls carrying credentials', () => {
    const result = checkShareUrl('https://user:pass@example.com/private');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe('internalHost');
  });

  it('treats missing links as empty instead of a QR failure', () => {
    for (const url of ['', '   ', undefined as unknown as string]) {
      const result = checkShareUrl(url);
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.reason).toBe('empty');
    }
  });

  it('blocks over-long links after stripping tracking noise', () => {
    const long = `https://example.com/search?q=${'a'.repeat(SHARE_URL_MAX_BYTES)}`;
    const blocked = checkShareUrl(long);
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) expect(blocked.reason).toBe('tooLong');

    const padded = `https://example.com/p?utm_source=${'x'.repeat(600)}&id=7`;
    const allowed = checkShareUrl(padded);
    expect(allowed.ok).toBe(true);
    if (allowed.ok) {
      expect(allowed.removedParams).toEqual(['utm_source']);
      expect(allowed.url).toBe('https://example.com/p?id=7');
    }
  });

  it('keeps the original-link switch off when only the cleaned address fits', () => {
    const original = `https://example.com/p?utm_source=${'x'.repeat(800)}&id=7`;
    expect(checkShareUrl(original).ok).toBe(true);
    expect(fitsQrPayloadForShare(original)).toBe(false);
    expect(fitsQrPayloadForShare('https://example.com/p?id=7')).toBe(true);
  });

  it('measures length in utf-8 bytes rather than characters', () => {
    const chinese = `https://example.com/搜索结果?q=${'中'.repeat(240)}`;
    const result = checkShareUrl(chinese);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe('tooLong');
  });
});

describe('qr matrix encoding', () => {
  it('builds a matrix with a valid finder pattern', () => {
    const matrix = encodeQrMatrix('https://example.com/docs/page?id=42');
    expect(matrix).not.toBeNull();
    if (!matrix) return;
    expect(matrix.moduleCount).toBeGreaterThanOrEqual(21);
    expect(matrix.moduleCount).toBeLessThanOrEqual(177);
    expect(matrix.rows).toHaveLength(matrix.moduleCount);

    for (let index = 0; index < 7; index += 1) {
      expect(matrix.rows[0]![index]).toBe(true);
      expect(matrix.rows[index]![0]).toBe(true);
    }
    expect(matrix.rows[0]![7]).toBe(false);
    expect(matrix.rows[1]![1]).toBe(false);
    expect(matrix.rows[3]![3]).toBe(true);
  });

  it('encodes non-ascii urls as utf-8 bytes instead of truncating them', () => {
    const ascii = encodeQrMatrix('a'.repeat(40));
    const chinese = encodeQrMatrix('中'.repeat(40));
    expect(ascii).not.toBeNull();
    expect(chinese).not.toBeNull();
    if (!ascii || !chinese) return;
    expect(chinese.moduleCount).toBeGreaterThan(ascii.moduleCount);
  });

  it('returns null for empty or over-capacity content', () => {
    expect(encodeQrMatrix('')).toBeNull();
    expect(encodeQrMatrix('   ')).toBeNull();
    expect(encodeQrMatrix('a'.repeat(3000))).toBeNull();
  });
});

describe('qr layout', () => {
  it('keeps every module on an integer pixel with the quiet zone included', () => {
    const layout = computeQrLayout(25);
    expect(layout.cell).toBeGreaterThanOrEqual(2);
    expect(Number.isInteger(layout.cell)).toBe(true);
    expect(layout.cssSize).toBe(layout.cell * (25 + QR_QUIET_ZONE_MODULES * 2));
    expect(layout.cssSize).toBeLessThanOrEqual(320);
  });

  it('grows the canvas instead of shrinking modules below 2px', () => {
    const dense = computeQrLayout(177);
    expect(dense.cell).toBe(2);
    expect(dense.cssSize).toBe(2 * (177 + QR_QUIET_ZONE_MODULES * 2));
  });
});
