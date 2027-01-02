import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WebMemoryDatabase } from '../database/db';
import { FollowingService, getFeedSourceLabel, resolveGitHubFeed } from '../services/followingService';
import type { FeedRecord, PageUpdateRecord, TrackedPageRecord } from '../types';

let seq = 0;
const dbs: WebMemoryDatabase[] = [];
function makeDb() {
  const db = new WebMemoryDatabase(`Following_${Date.now()}_${seq++}`);
  dbs.push(db);
  return db;
}

let crawlAllowed = true;
const fetchPaths: string[] = [];

function rssXml(title: string, itemLink: string, itemTitle = 'Release v1.0'): string {
  return `<?xml version="1.0"?><rss><channel><title>${title}</title>
    <item><title>${itemTitle}</title><link>${itemLink}</link><description>更新说明内容</description></item>
  </channel></rss>`;
}

function pageHtml(title: string, body: string): string {
  return `<html><head><title>${title}</title></head><body><article><p>${body}</p></article></body></html>`;
}

beforeEach(() => {
  crawlAllowed = true;
  fetchPaths.length = 0;
  vi.stubGlobal('chrome', {
    permissions: {
      contains: async () => crawlAllowed,
      request: async () => crawlAllowed,
    },
  });
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    fetchPaths.push(url);
    if (url === 'https://github.com/owner/repo/releases.atom') {
      return new Response(rssXml('owner/repo Releases', 'https://github.com/owner/repo/releases/tag/v1.0'), { status: 200 });
    }
    if (url === 'https://github.com/acme/tool/releases.atom') {
      return new Response(rssXml('acme/tool Releases', 'https://github.com/acme/tool/releases/tag/v2.0'), { status: 200 });
    }
    if (url === 'http://webmemory.test:4312/feed.xml' || url === 'http://webmemory.test:4312/blog/feed.xml' || url === 'http://webmemory.test:4312/atom.xml') {
      return new Response(rssXml('测试订阅源', 'http://webmemory.test:4312/post/1', '测试文章'), { status: 200 });
    }
    if (url === 'http://webmemory.test:4312/blog') {
      return new Response('<html><head><link rel="alternate" type="application/rss+xml" href="/blog/feed.xml"></head><body></body></html>', { status: 200 });
    }
    if (url === 'http://webmemory.test:4312/blog/only-page') {
      return new Response(pageHtml('栏目页', '这是一个没有订阅源的栏目页面，用于验证自动回退到网页更新监控模式。'), { status: 200 });
    }
    if (url === 'http://webmemory.test:4312/article/1') {
      return new Response(pageHtml('普通文章页', '这是一篇普通网页文章的正文内容，长度足够用于首次快照读取与变化监控。'), { status: 200 });
    }
    if (url === 'http://webmemory.test:4312/broken') {
      return new Response('error', { status: 500, statusText: 'Server Error' });
    }
    return new Response('not found', { status: 404 });
  }));
});

afterEach(async () => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  await Promise.all(dbs.splice(0).map((db) => db.delete()));
});

describe('URL type detection helpers', () => {
  it('resolves GitHub repository and release URLs to releases.atom feeds', () => {
    expect(resolveGitHubFeed('https://github.com/owner/repo')).toEqual({
      feedUrl: 'https://github.com/owner/repo/releases.atom',
      siteUrl: 'https://github.com/owner/repo',
      suggestedTitle: 'owner/repo Releases',
    });
    expect(resolveGitHubFeed('https://github.com/owner/repo.git')?.feedUrl).toBe('https://github.com/owner/repo/releases.atom');
    expect(resolveGitHubFeed('https://github.com/owner/repo/releases')?.feedUrl).toBe('https://github.com/owner/repo/releases.atom');
    expect(resolveGitHubFeed('https://github.com/owner/repo/releases.atom')?.feedUrl).toBe('https://github.com/owner/repo/releases.atom');
    expect(resolveGitHubFeed('https://github.com/topics')).toBeNull();
    expect(resolveGitHubFeed('https://github.com/orgs/foo')).toBeNull();
    expect(resolveGitHubFeed('https://github.com/owner/repo/issues')).toBeNull();
    expect(resolveGitHubFeed('https://notgithub.com/owner/repo')).toBeNull();
  });

  it('labels GitHub release feeds distinctly from generic RSS feeds', () => {
    expect(getFeedSourceLabel('https://github.com/owner/repo/releases.atom')).toBe('GitHub Release');
    expect(getFeedSourceLabel('https://example.com/feed.xml')).toBe('RSS 订阅');
  });
});

describe('FollowingService unified follow flow', () => {
  it('auto-adds GitHub releases, direct feeds, site feeds and fallback pages', async () => {
    const db = makeDb();
    const following = new FollowingService(db);

    const github = await following.addFollow('https://github.com/owner/repo');
    expect(github).toMatchObject({ kind: 'feed', sourceLabel: 'GitHub Release', firstStatus: 'ok', url: 'https://github.com/owner/repo/releases.atom' });
    expect(await following.discovery.getEnabledSetting()).toBe(true);

    const direct = await following.addFollow('http://webmemory.test:4312/feed.xml');
    expect(direct).toMatchObject({ kind: 'feed', sourceLabel: 'RSS 订阅', firstStatus: 'ok' });

    const site = await following.addFollow('http://webmemory.test:4312/blog');
    expect(site.kind).toBe('feed');
    expect(site.url).toBe('http://webmemory.test:4312/blog/feed.xml');

    const sectionFallback = await following.addFollow('http://webmemory.test:4312/blog/only-page');
    expect(sectionFallback).toMatchObject({ kind: 'page', firstStatus: 'ok', sourceLabel: '网页更新' });

    const page = await following.addFollow('http://webmemory.test:4312/article/1');
    expect(page).toMatchObject({ kind: 'page', title: '普通文章页', firstStatus: 'ok' });

    const overview = await following.getOverview(30);
    expect(overview.items.filter((item) => item.kind === 'feed').length).toBe(3);
    expect(overview.items.filter((item) => item.kind === 'page').length).toBe(2);
    expect(overview.items.some((item) => item.sourceLabel === 'GitHub Release')).toBe(true);
    const article = overview.items.find((item) => item.url === 'http://webmemory.test:4312/article/1');
    expect(article).toMatchObject({ status: 'ok', statusText: '正常监控', intervalMinutes: 60, scheduleMode: 'auto' });
  });

  it('reports failed first page fetch as pending/error detail without losing the follow item', async () => {
    const db = makeDb();
    const following = new FollowingService(db);
    const added = await following.addFollow('http://webmemory.test:4312/broken');
    expect(added.kind).toBe('page');
    expect(added.firstStatus).toBe('error');
    expect(added.error).toContain('HTTP 500');
    const overview = await following.getOverview(10);
    expect(overview.items[0]).toMatchObject({ status: 'error', statusText: '检查失败' });
  });

  it('rejects unsafe URLs and requires crawl permission', async () => {
    const db = makeDb();
    const following = new FollowingService(db);
    await expect(following.addFollow('http://127.0.0.1:8080/feed.xml')).rejects.toThrow('仅支持访问公网网页地址');
    await expect(following.addFollow('http://localhost/feed')).rejects.toThrow('仅支持访问公网网页地址');
    await expect(following.addFollow('ftp://example.com/feed')).rejects.toThrow('http:// 或 https://');
    crawlAllowed = false;
    await expect(following.addFollow('http://webmemory.test:4312/feed.xml')).rejects.toThrow('授权网站抓取权限');
  });

  it('maps unified statuses for pages and feeds', async () => {
    const db = makeDb();
    const following = new FollowingService(db);
    const now = Date.now();
    const basePage: Omit<TrackedPageRecord, 'id'> = {
      url: 'http://webmemory.test:4312/p',
      title: '页面',
      domain: 'webmemory.test',
      intervalMinutes: 60,
      enabled: true,
      lastCheckedAt: now,
      nextCheckAt: now + 60_000,
      lastContentHash: 'hash',
      lastContentText: 'text',
      lastStatus: 'ok',
      changeCount: 0,
      createdAt: now,
      updatedAt: now,
    };
    const pausedId = await db.trackedPages.add({ ...basePage, url: 'http://webmemory.test:4312/paused', title: '暂停页面', enabled: false });
    await db.trackedPages.add({ ...basePage, url: 'http://webmemory.test:4312/error', title: '错误页面', lastStatus: 'error', lastError: '网络错误' });
    await db.trackedPages.add({ ...basePage, url: 'http://webmemory.test:4312/pending', title: '等待页面', lastStatus: 'never', lastContentHash: '' });
    await db.trackedPages.add({ ...basePage, url: 'http://webmemory.test:4312/ok', title: '正常页面' });
    const updatedId = await db.trackedPages.add({ ...basePage, url: 'http://webmemory.test:4312/updated', title: '有更新页面', changeCount: 1 });
    const update: Omit<PageUpdateRecord, 'id'> = {
      trackedPageId: updatedId,
      url: 'http://webmemory.test:4312/updated',
      title: '有更新页面',
      summary: '发现更新内容',
      changedAt: now,
      read: false,
    };
    await db.pageUpdates.add(update);

    const baseFeed: Omit<FeedRecord, 'id'> = {
      url: 'http://webmemory.test:4312/f.xml',
      siteUrl: 'http://webmemory.test:4312',
      title: '订阅源',
      domain: 'webmemory.test',
      sourceType: 'custom',
      enabled: true,
      lastFetchedAt: now,
      lastStatus: 'ok',
      itemCount: 2,
      createdAt: now,
      updatedAt: now,
    };
    await db.feeds.add({ ...baseFeed, url: 'https://github.com/owner/repo/releases.atom', title: 'GitHub 发布', enabled: false });
    await db.feeds.add({ ...baseFeed, url: 'http://webmemory.test:4312/error-feed', title: '失败订阅', lastStatus: 'error', lastError: '解析失败' });
    await db.feeds.add({ ...baseFeed, url: 'http://webmemory.test:4312/pending-feed', title: '等待订阅', lastStatus: 'never' });
    await db.feeds.add({ ...baseFeed, url: 'http://webmemory.test:4312/ok-feed', title: '正常订阅' });

    const overview = await following.getOverview(30);
    expect(overview.unreadCount).toBe(1);
    expect(overview.updates).toHaveLength(1);
    const byTitle = new Map(overview.items.map((item) => [item.title, item]));
    expect(byTitle.get('有更新页面')).toMatchObject({ status: 'updated', statusText: '发现更新', unreadUpdates: 1 });
    expect(byTitle.get('暂停页面')).toMatchObject({ status: 'paused', statusText: '已暂停' });
    expect(byTitle.get('错误页面')).toMatchObject({ status: 'error', statusText: '检查失败', statusDetail: '网络错误' });
    expect(byTitle.get('等待页面')).toMatchObject({ status: 'pending', statusText: '等待首次检查' });
    expect(byTitle.get('正常页面')).toMatchObject({ status: 'ok', statusText: '正常监控' });
    expect(byTitle.get('GitHub 发布')).toMatchObject({ status: 'paused', sourceLabel: 'GitHub Release' });
    expect(byTitle.get('失败订阅')).toMatchObject({ status: 'error', statusText: '检查失败' });
    expect(byTitle.get('等待订阅')).toMatchObject({ status: 'pending', statusText: '等待首次检查' });
    expect(byTitle.get('正常订阅')).toMatchObject({ status: 'ok', sourceLabel: 'RSS 订阅' });
    expect(overview.items[0]?.status).toBe('updated');

    await following.setEnabled('page', pausedId, true);
    expect((await db.trackedPages.get(pausedId))?.enabled).toBe(true);
    await following.setEnabled('page', updatedId, false);
    expect((await db.trackedPages.get(updatedId))?.enabled).toBe(false);

    const feed = (await db.feeds.toArray())[0]!;
    await following.setInterval('feed', feed.id!, 30);
    expect((await db.feeds.get(feed.id!))?.intervalMinutes).toBe(30);
    await following.remove('feed', feed.id!);
    expect(await db.feeds.get(feed.id!)).toBeUndefined();
    await following.remove('page', updatedId);
    expect(await db.trackedPages.get(updatedId)).toBeUndefined();
    expect(await db.pageUpdates.count()).toBe(0);
  });

  it('checks a single followed page now and marks updates read through repository', async () => {
    const db = makeDb();
    const following = new FollowingService(db);
    const added = await following.addFollow('http://webmemory.test:4312/article/1');
    expect(added.kind).toBe('page');
    const outcome = await following.checkPageNow(added.id);
    expect(outcome.status).toBe('unchanged');
    expect(await following.tracking.getOverview()).toMatchObject({ unreadCount: 0 });
  });

  it('automatically follows frequent domains without RSS and honors manual removal', async () => {
    const db = makeDb();
    const following = new FollowingService(db);
    const now = Date.now();
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith('https://frequent.example/')) {
        return new Response(pageHtml('常看栏目', '这是一个没有 RSS 的高频栏目页，正文长度足以建立首次网页快照。'), { status: 200 });
      }
      return new Response('not found', { status: 404 });
    }));

    await following.historyRepository.upsertBatch([{
      url: 'https://frequent.example/article/1',
      title: '高频文章',
      domain: 'frequent.example',
      firstVisitTime: now - 86_400_000,
      lastVisitTime: now,
      visitCount: 12,
      totalDwellMs: 5 * 60_000,
      activeDays: 4,
    }]);

    const first = await following.autoFollowFrequentSites({ force: true });
    expect(first).toMatchObject({ scannedDomains: 1, candidateDomains: 1, added: 1, pages: 1, feeds: 0 });
    const pages = await db.trackedPages.toArray();
    expect(pages).toHaveLength(1);
    expect(pages[0]).toMatchObject({
      domain: 'frequent.example',
      url: 'https://frequent.example/',
      sourceType: 'auto',
    });

    // 已有该域名的关注项时不会重复添加。
    const second = await following.autoFollowFrequentSites({ force: true });
    expect(second.added).toBe(0);
    expect(await db.trackedPages.count()).toBe(1);

    await following.remove('page', pages[0]!.id!);
    const afterRemove = await following.autoFollowFrequentSites({ force: true });
    expect(afterRemove.added).toBe(0);
    expect(await db.trackedPages.count()).toBe(0);
    const decisions = await following.discovery.getAutoSourceDecisions();
    expect(decisions['frequent.example']).toMatchObject({ status: 'dismissed' });

    // 用户手动重新添加后，解除自动忽略状态。
    const manual = await following.addFollow('https://frequent.example/news');
    expect(manual.kind).toBe('page');
    const manualDecision = (await following.discovery.getAutoSourceDecisions())['frequent.example'];
    expect(manualDecision).toMatchObject({ status: 'added', manual: true });
  });

  it('discovers RSS for newly frequent domains even when another feed already exists', async () => {
    const db = makeDb();
    const following = new FollowingService(db);
    await following.addFollow('http://webmemory.test:4312/feed.xml');

    const now = Date.now();
    await following.historyRepository.upsertBatch([{
      url: 'https://rss.example.com/article/1',
      title: '高频博客文章',
      domain: 'rss.example.com',
      firstVisitTime: now - 86_400_000,
      lastVisitTime: now,
      visitCount: 10,
      totalDwellMs: 4 * 60_000,
      activeDays: 3,
    }]);

    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === 'https://rss.example.com/feed.xml') {
        return new Response(rssXml('高频博客', 'https://rss.example.com/article/1'), {
          status: 200,
          headers: { 'content-type': 'application/rss+xml' },
        });
      }
      return new Response('not found', { status: 404 });
    }));

    const added = await following.discovery.discoverAutoFeeds(5);
    expect(added).toBe(1);
    const feeds = await db.feeds.toArray();
    expect(feeds).toHaveLength(2);
    expect(feeds.some((feed) => feed.domain === 'rss.example.com' && feed.sourceType === 'auto')).toBe(true);
  });
});
