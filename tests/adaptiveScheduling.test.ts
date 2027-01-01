import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WebMemoryDatabase } from '../database/db';
import { TrackingService } from '../services/trackingService';

let seq = 0;
const dbs: WebMemoryDatabase[] = [];
const html = `<html><head><title>自适应页面</title></head><body><article>
  <p>这是一段足够长的页面正文，用于通过正文提取和内容哈希比较。</p>
</article></body></html>`;

beforeEach(() => {
  vi.stubGlobal('chrome', {
    permissions: {
      contains: async () => true,
      request: async () => true,
    },
  });
  vi.stubGlobal('fetch', vi.fn(async () => new Response(html, {
    status: 200,
    headers: { 'content-type': 'text/html' },
  })));
});

afterEach(async () => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  await Promise.all(dbs.splice(0).map((db) => db.delete()));
});

describe('TrackingService adaptive schedule persistence', () => {
  it('lengthens intervals after stable checks and applies failure backoff', async () => {
    const db = new WebMemoryDatabase(`Adaptive_${Date.now()}_${seq++}`);
    dbs.push(db);
    const tracking = new TrackingService(db);
    const page = await tracking.addTrackedPage('https://example.com/adaptive', 60);

    await tracking.checkTrackedPage(page.id!);
    let current = await db.trackedPages.get(page.id!);
    expect(current?.effectiveIntervalMinutes).toBe(60);
    expect(current?.unchangedCheckCount).toBe(1);

    await db.trackedPages.update(page.id!, {
      unchangedCheckCount: 11,
      lastChangeAt: Date.now() - 25 * 60 * 60_000,
      nextCheckAt: Date.now() - 1_000,
    });
    await tracking.checkTrackedPage(page.id!);
    current = await db.trackedPages.get(page.id!);
    expect(current?.effectiveIntervalMinutes).toBe(120);
    expect(current?.unchangedCheckCount).toBe(12);

    vi.mocked(fetch).mockResolvedValueOnce(new Response('server error', { status: 500 }));
    await db.trackedPages.update(page.id!, {
      failureCount: 4,
      nextCheckAt: Date.now() - 1_000,
    });
    await tracking.checkTrackedPage(page.id!);
    current = await db.trackedPages.get(page.id!);
    expect(current?.lastStatus).toBe('error');
    expect(current?.failureCount).toBe(5);
    expect(current?.nextCheckAt).toBeGreaterThan(Date.now() + 75 * 60_000);
    expect(current?.nextCheckAt).toBeLessThan(Date.now() + 85 * 60_000);
  });

  it('keeps a manually selected interval as manual and can return to auto', async () => {
    const db = new WebMemoryDatabase(`Manual_${Date.now()}_${seq++}`);
    dbs.push(db);
    const tracking = new TrackingService(db);
    const page = await tracking.addTrackedPage('https://example.com/manual', 60);

    await tracking.setInterval(page.id!, 360);
    let current = await db.trackedPages.get(page.id!);
    expect(current?.scheduleMode).toBe('manual');
    expect(current?.effectiveIntervalMinutes).toBe(360);

    await tracking.setAutoInterval(page.id!);
    current = await db.trackedPages.get(page.id!);
    expect(current?.scheduleMode).toBe('auto');
    expect(current?.effectiveIntervalMinutes).toBe(360);
  });
});
