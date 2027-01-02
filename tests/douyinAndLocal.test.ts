import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WebMemoryDatabase } from '../database/db';
import { ExposureRepository } from '../database/exposureRepository';
import { ExposureService } from '../services/exposureService';
import { classifyReturningInterest } from '../analysis/consumption';
import { interleaveFeed } from '../analysis/feedInterleave';
import { fetchHotList } from '../collectors/hotFeed';
import type { InterestProfile } from '../analysis/interestProfile';

vi.mock('../collectors/webCrawler', async () => {
  const actual = await vi.importActual<typeof import('../collectors/webCrawler')>('../collectors/webCrawler');
  return { ...actual, fetchTextResource: vi.fn() };
});

const { fetchTextResource } = await import('../collectors/webCrawler');
const fetchTextResourceMock = vi.mocked(fetchTextResource);

const dbs: WebMemoryDatabase[] = [];
function makeDb(name: string) {
  const db = new WebMemoryDatabase(`${name}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`);
  dbs.push(db);
  return db;
}

afterEach(async () => {
  fetchTextResourceMock.mockReset();
  await Promise.all(dbs.splice(0).map((db) => db.delete()));
});

function emptyProfile(): InterestProfile {
  return { termWeights: {}, negativeWeights: {}, topicVectors: [], unresolvedQueries: [], preferredDomains: {} };
}

describe('returning interest classification', () => {
  it('separates finished / skipped / unfinished', () => {
    // 20s 是「读完」的线；5s 以下算秒退；中间那一段才是真的没读完。
    expect(classifyReturningInterest(30_000)).toBe('finished');
    expect(classifyReturningInterest(20_000)).toBe('finished');
    expect(classifyReturningInterest(19_999)).toBe('unfinished');
    expect(classifyReturningInterest(5_000)).toBe('unfinished');
    expect(classifyReturningInterest(4_999)).toBe('skipped');
    expect(classifyReturningInterest(0)).toBe('skipped');
    // 脏数据不该被当成「读完」而永久丢掉
    expect(classifyReturningInterest(Number.NaN)).toBe('skipped');
  });
});

describe('local candidates follow real dwell, not the snapshot taken at visit time', () => {
  it('drops finished ones, defers quick skips, keeps the unfinished middle band', async () => {
    const db = makeDb('localcand');
    const exposures = new ExposureRepository(db);
    const now = Date.now();
    const base = {
      platform: 'douyin' as const,
      summary: '',
      visitCount: 1,
      dwellMs: 0, // 入库那一刻的停留永远是 0，真实时长要等注意力结算
      firstSeenAt: now - 3_600_000,
      extraction: 'og' as const,
      status: 'ok' as const,
    };
    const urls = {
      skipped: 'https://www.douyin.com/video/7000000000000000001',
      unfinished: 'https://www.douyin.com/video/7000000000000000002',
      finished: 'https://www.douyin.com/video/7000000000000000003',
      stale: 'https://www.douyin.com/video/7000000000000000004',
    };
    await exposures.upsert({ ...base, url: urls.skipped, canonicalUrl: urls.skipped, title: '刚点开就划走的视频', lastSeenAt: now - 1_800_000 });
    await exposures.upsert({ ...base, url: urls.unfinished, canonicalUrl: urls.unfinished, title: '看到一半关掉的视频教程', lastSeenAt: now - 1_800_000 });
    await exposures.upsert({ ...base, url: urls.finished, canonicalUrl: urls.finished, title: '已经完整看完的纪录片', lastSeenAt: now - 1_800_000 });
    // 8 天前秒退的：超出 7 天重试窗，重新给一次机会
    await exposures.upsert({ ...base, url: urls.stale, canonicalUrl: urls.stale, title: '八天前秒退的旧视频', lastSeenAt: now - 8 * 86_400_000 });

    const historyRow = (url: string, title: string, totalDwellMs: number) => ({
      url,
      title,
      domain: 'www.douyin.com',
      firstVisitTime: now - 3_600_000,
      lastVisitTime: now - 1_800_000,
      visitCount: 1,
      totalDwellMs,
      createdAt: now - 3_600_000,
      updatedAt: now - 1_800_000,
    });
    await db.history.bulkPut([
      historyRow(urls.skipped, '刚点开就划走的视频', 1_200),
      historyRow(urls.unfinished, '看到一半关掉的视频教程', 11_000),
      historyRow(urls.finished, '已经完整看完的纪录片', 42_000),
      historyRow(urls.stale, '八天前秒退的旧视频', 800),
    ]);

    const service = new ExposureService(db);
    const picked = await service.listLocalCandidates(emptyProfile(), 12, now);
    const titles = picked.map((item) => item.title);

    expect(titles).toContain('看到一半关掉的视频教程');
    expect(titles).toContain('八天前秒退的旧视频');
    expect(titles).not.toContain('已经完整看完的纪录片');
    expect(titles).not.toContain('刚点开就划走的视频');
    // 本地候选一律标成 local，界面据此显示平台名而不是站点域名
    expect(picked.every((item) => item.sourceType === 'local')).toBe(true);
  });
});

describe('douyin topic list', () => {
  it('parses the public word list into search links without inventing content', async () => {
    fetchTextResourceMock.mockResolvedValue(
      JSON.stringify({
        status_code: 0,
        word_list: [
          { word: '交换新年旅行愿望清单', hot_value: 12_193_457, label: 3 },
          { word: '冬日冷资源成为拉动经济的热产业', hot_value: 12_154_732, label: 3 },
          { word: '', hot_value: 1, label: 0 },
        ],
      }),
    );

    const items = await fetchHotList('douyin', { limit: 50 });
    expect(items).toHaveLength(2);
    expect(items[0]!.platform).toBe('douyin');
    expect(items[0]!.rank).toBe(1);
    expect(items[0]!.title).toBe('交换新年旅行愿望清单');
    // 话题词只能指向站内搜索：不伪造内容页链接
    expect(items[0]!.url).toBe(`https://www.douyin.com/search/${encodeURIComponent('交换新年旅行愿望清单')}`);
    expect(items[0]!.url).not.toContain('/video/');
    // 热度数值不外泄、也不参与排序
    expect(JSON.stringify(items)).not.toContain('12193457');
  });

  it('fails loudly on an unexpected payload so the caller can cool the platform down', async () => {
    fetchTextResourceMock.mockResolvedValue(JSON.stringify({ status_code: 1, status_msg: "Url doesn't match" }));
    await expect(fetchHotList('douyin', { limit: 50 })).rejects.toThrow();
  });
});

describe('per-platform hot cap with three platforms', () => {
  it('splits a batch evenly instead of letting one platform take half', () => {
    const main = Array.from({ length: 12 }, (_, i) => ({ id: `main-${i}`, platform: undefined as string | undefined }));
    const hot = ['zhihu', 'weibo', 'douyin'].flatMap((platform) =>
      Array.from({ length: 6 }, (_, i) => ({ id: `${platform}-${i}`, platform })),
    );
    // 冷启动 share 0.5 → 一批 12 条热点；三家平分 → 每家 4 条。
    const result = interleaveFeed(main, hot, 0.5, { platformOf: (item) => item.platform });
    const counts = new Map<string, number>();
    for (const item of result) {
      if (item.id.startsWith('main-')) continue;
      counts.set(item.platform!, (counts.get(item.platform!) ?? 0) + 1);
    }
    expect([...counts.values()]).toEqual([4, 4, 4]);
  });

  it('still refuses to give a single available platform the whole batch', () => {
    const main = Array.from({ length: 12 }, (_, i) => ({ id: `main-${i}`, platform: undefined as string | undefined }));
    const hot = Array.from({ length: 8 }, (_, i) => ({ id: `zhihu-${i}`, platform: 'zhihu' }));
    const result = interleaveFeed(main, hot, 0.5, { platformOf: (item) => item.platform });
    expect(result.filter((item) => item.id.startsWith('zhihu-'))).toHaveLength(6);
  });
});
