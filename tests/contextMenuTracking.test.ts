import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WebMemoryDatabase } from '../database/db';
import { TrackingService } from '../services/trackingService';
import {
  TRACK_PAGE_MENU_ID,
  handleTrackPageMenuClick,
  setupTrackPageContextMenu,
} from '../services/contextMenuTracking';
import { NOTIFICATION_URLS_KEY, sendTrackStatusNotification } from '../utils/notifications';
import { parseDiscoverBackup } from '../backup/importValidator';
import type { PageUpdateRecord } from '../types';

let seq = 0;
const dbs: WebMemoryDatabase[] = [];
function makeDb() {
  const db = new WebMemoryDatabase(`ContextMenuTrack_${Date.now()}_${seq++}`);
  dbs.push(db);
  return db;
}

function makePageHtml(title: string, paragraphs: string[]): string {
  return `<html><head><title>${title}</title></head><body><article>${paragraphs
    .map((p) => `<p>${p}</p>`)
    .join('')}</article></body></html>`;
}

const BASE_PARAGRAPHS = [
  '第一段用于说明页面监控的基础功能与使用方式，确保正文内容长度充足。',
  '第二段介绍索引结构与检索流程，并给出常见问题的处理建议和示例。',
  '第三段说明数据同步与备份策略，保证内容在不同设备之间保持一致。',
  '第四段补充性能调优技巧与监控指标，帮助读者快速定位瓶颈问题。',
  '第五段总结常见误区与实践经验，并提醒关注版本更新记录与公告。',
];

const MESSAGES: Record<string, string> = {
  contextMenuTrackPage: '跟踪此网页',
  notificationImportant: '重要更新',
  notificationPageUpdate: '页面更新',
  notificationTrackStarted: '已加入跟踪',
  notificationTrackResumed: '已恢复跟踪',
  notificationTrackAlready: '已在跟踪列表',
  notificationTrackFailed: '无法跟踪此页面',
  notificationTrackStartedBody: '已加入跟踪，发现重要变化时会通知你。',
  notificationTrackResumedBody: '已恢复跟踪，将按计划检查更新。',
  notificationTrackAlreadyBody: '该网页已在跟踪列表中，可在管理页查看或取消。',
  notificationTrackPermissionBody: '未授予网站访问权限；授权后会继续检查更新。',
  notificationTrackFailedBody: '未能将此网页加入跟踪。',
};

let crawlGranted = true;
let createdMenus: Array<Record<string, unknown>> = [];
let notificationsCreated: Array<{ id: string; options: Record<string, unknown> }> = [];
let sessionStore: Record<string, unknown> = {};
let currentHtml = '';
let currentEtag = '"v1"';
let currentLastModified = 'Wed, 01 Jan 2026 00:00:00 GMT';
let fetchGate: Promise<void> | null = null;
let fetchCalls: Array<{ url: string; headers: Record<string, string> }> = [];

beforeEach(() => {
  crawlGranted = true;
  createdMenus = [];
  notificationsCreated = [];
  sessionStore = {};
  currentHtml = '';
  currentEtag = '"v1"';
  currentLastModified = 'Wed, 01 Jan 2026 00:00:00 GMT';
  fetchGate = null;
  fetchCalls = [];

  vi.stubGlobal('chrome', {
    permissions: {
      contains: vi.fn(async () => crawlGranted),
      request: vi.fn(async () => crawlGranted),
    },
    contextMenus: {
      removeAll: vi.fn((cb?: () => void) => {
        cb?.();
      }),
      create: vi.fn((options: Record<string, unknown>, cb?: () => void) => {
        createdMenus.push(options);
        cb?.();
        return TRACK_PAGE_MENU_ID;
      }),
    },
    notifications: {
      create: vi.fn(async (id: string, options: Record<string, unknown>) => {
        notificationsCreated.push({ id, options });
        return id;
      }),
    },
    storage: {
      session: {
        get: vi.fn(async (key: string) => ({ [key]: sessionStore[key] ?? {} })),
        set: vi.fn(async (values: Record<string, unknown>) => {
          Object.assign(sessionStore, values);
        }),
      },
    },
    runtime: {
      getURL: vi.fn((path: string) => `chrome-extension://test/${path}`),
      lastError: undefined,
    },
    i18n: {
      getMessage: vi.fn((key: string) => MESSAGES[key] ?? ''),
    },
  });

  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const headers = { ...((init?.headers as Record<string, string> | undefined) ?? {}) };
      fetchCalls.push({ url, headers });
      if (fetchGate) await fetchGate;
      if (url.includes('/broken')) {
        return new Response('error', { status: 500, statusText: 'Server Error' });
      }
      if (headers['If-None-Match'] && headers['If-None-Match'] === currentEtag) {
        return new Response(null, {
          status: 304,
          headers: { etag: currentEtag, 'last-modified': currentLastModified },
        });
      }
      return new Response(currentHtml, {
        status: 200,
        headers: {
          'content-type': 'text/html',
          etag: currentEtag,
          'last-modified': currentLastModified,
        },
      });
    }),
  );
});

afterEach(async () => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  await Promise.all(dbs.splice(0).map((db) => db.delete()));
});

describe('Context menu registration', () => {
  it('registers exactly one WebMemory track item for http/https pages', () => {
    const removeAll = (chrome.contextMenus as unknown as { removeAll: ReturnType<typeof vi.fn> }).removeAll;
    setupTrackPageContextMenu();
    expect(removeAll).toHaveBeenCalledTimes(1);
    expect(createdMenus).toHaveLength(1);
    expect(createdMenus[0]).toMatchObject({
      id: TRACK_PAGE_MENU_ID,
      title: '跟踪此网页',
      documentUrlPatterns: ['http://*/*', 'https://*/*'],
    });
    expect(createdMenus[0]?.contexts).toEqual(expect.arrayContaining(['page', 'link', 'image', 'selection']));
  });
});

describe('Track this page context menu click flow', () => {
  it('saves a lightweight record immediately, starts background check asynchronously and skips network before permission', async () => {
    const db = makeDb();
    const tracking = new TrackingService(db);
    currentHtml = makePageHtml('文章标题', BASE_PARAGRAPHS);

    let resolvePermission!: (granted: boolean) => void;
    const permissionPromise = new Promise<boolean>((resolve) => {
      resolvePermission = resolve;
    });
    const requestPermission = vi.fn(() => permissionPromise);
    const notifyStatus = vi.fn(async (_kind: string, _title: string, _options?: { permissionRequired?: boolean; error?: string }) => undefined);
    const notifyChanged = vi.fn();

    const click = handleTrackPageMenuClick(
      { menuItemId: TRACK_PAGE_MENU_ID, pageUrl: 'http://watch.example.com/article?utm_source=feed#top' },
      { url: 'http://watch.example.com/article?utm_source=feed#top', title: '文章标题' },
      { tracking, requestPermission, notifyStatus, notifyChanged },
    );

    // Permission request must be triggered synchronously from the click gesture.
    expect(requestPermission).toHaveBeenCalledTimes(1);

    await vi.waitFor(async () => {
      expect(await db.trackedPages.count()).toBe(1);
    });
    const created = (await db.trackedPages.toArray())[0]!;
    expect(created).toMatchObject({
      url: 'http://watch.example.com/article',
      title: '文章标题',
      enabled: true,
      lastStatus: 'never',
      lastCheckedAt: 0,
      changeCount: 0,
    });
    expect(created.createdAt).toBeGreaterThan(0);
    expect(created.nextCheckAt).toBe(created.createdAt);
    expect(fetchCalls).toHaveLength(0);
    expect(await db.pageSnapshots.count()).toBe(0);
    expect(notifyChanged).toHaveBeenCalledWith('context-menu-track');
    expect(notifyStatus).not.toHaveBeenCalled();

    resolvePermission(true);
    await click;

    await vi.waitFor(async () => {
      const row = await db.trackedPages.get(created.id!);
      expect(row?.lastStatus).toBe('ok');
      expect(await db.pageSnapshots.count()).toBe(1);
    });
    const checked = await db.trackedPages.get(created.id!);
    expect(checked?.createdAt).toBe(created.createdAt);
    expect(checked?.lastCheckedAt).toBeGreaterThan(0);
    expect(checked?.lastContentHash.length).toBeGreaterThan(10);
    expect(fetchCalls).toHaveLength(1);
    expect(fetchCalls[0]!.url).toBe('http://watch.example.com/article');
    expect(notifyStatus.mock.calls[0]?.[0]).toBe('started');
    expect(notifyStatus.mock.calls[0]?.[1]).toBe('文章标题');
    await vi.waitFor(() => {
      expect(notifyChanged).toHaveBeenCalledWith('tracking-check');
    });
  });

  it('does not create duplicates, resumes paused pages and records permission hints when denied', async () => {
    const db = makeDb();
    const tracking = new TrackingService(db);
    currentHtml = makePageHtml('去重页面', BASE_PARAGRAPHS);

    const notifyStatus = vi.fn(async (_kind: string, _title: string, _options?: { permissionRequired?: boolean; error?: string }) => undefined);
    await handleTrackPageMenuClick(
      { menuItemId: TRACK_PAGE_MENU_ID },
      { url: 'http://watch.example.com/dup', title: '去重页面' },
      {
        tracking,
        requestPermission: vi.fn(async () => true),
        notifyStatus,
        notifyChanged: vi.fn(),
      },
    );
    await vi.waitFor(async () => {
      expect((await db.trackedPages.toArray())[0]?.lastStatus).toBe('ok');
    });
    const original = (await db.trackedPages.toArray())[0]!;
    const fetchCount = fetchCalls.length;

    await handleTrackPageMenuClick(
      { menuItemId: TRACK_PAGE_MENU_ID },
      { url: 'http://watch.example.com/dup/', title: '重复点击标题' },
      {
        tracking,
        requestPermission: vi.fn(async () => true),
        notifyStatus,
        notifyChanged: vi.fn(),
      },
    );
    expect(await db.trackedPages.count()).toBe(1);
    expect(fetchCalls.length).toBe(fetchCount);
    expect((await db.trackedPages.get(original.id!))?.createdAt).toBe(original.createdAt);
    const alreadyCall = notifyStatus.mock.calls.at(-1);
    expect(alreadyCall?.[0]).toBe('already');
    expect(alreadyCall?.[2]).toEqual({ permissionRequired: false });

    await tracking.setEnabled(original.id!, false);
    await handleTrackPageMenuClick(
      { menuItemId: TRACK_PAGE_MENU_ID },
      { url: 'http://watch.example.com/dup', title: '去重页面' },
      {
        tracking,
        requestPermission: vi.fn(async () => false),
        notifyStatus,
        notifyChanged: vi.fn(),
      },
    );
    const resumed = await db.trackedPages.get(original.id!);
    expect(resumed?.enabled).toBe(true);
    expect(resumed?.lastError).toContain('授权');
    expect(fetchCalls.length).toBe(fetchCount);
    const resumedCall = notifyStatus.mock.calls.at(-1);
    expect(resumedCall?.[0]).toBe('resumed');
    expect(resumedCall?.[2]).toEqual({ permissionRequired: true });
  });

  it('rejects unsafe URLs and ignores unrelated menu ids without touching the database', async () => {
    const db = makeDb();
    const tracking = new TrackingService(db);
    const requestPermission = vi.fn(async () => true);
    const notifyStatus = vi.fn(async (_kind: string, _title: string, _options?: { permissionRequired?: boolean; error?: string }) => undefined);

    await handleTrackPageMenuClick(
      { menuItemId: 'other-extension-item', pageUrl: 'http://watch.example.com/ignored' },
      { title: '忽略' },
      { tracking, requestPermission, notifyStatus },
    );
    expect(requestPermission).not.toHaveBeenCalled();
    expect(notifyStatus).not.toHaveBeenCalled();
    expect(await db.trackedPages.count()).toBe(0);

    await handleTrackPageMenuClick(
      { menuItemId: TRACK_PAGE_MENU_ID, pageUrl: 'http://127.0.0.1:8080/admin' },
      { title: '本地后台' },
      { tracking, requestPermission, notifyStatus },
    );
    expect(requestPermission).not.toHaveBeenCalled();
    expect(await db.trackedPages.count()).toBe(0);
    expect(notifyStatus).toHaveBeenCalledTimes(1);
    expect(notifyStatus.mock.calls[0]?.[0]).toBe('failed');
    expect((notifyStatus.mock.calls[0]?.[2] as { error?: string } | undefined)?.error).toContain('仅支持访问公网网页地址');

    await handleTrackPageMenuClick(
      { menuItemId: TRACK_PAGE_MENU_ID, pageUrl: 'ftp://example.com/file' },
      { title: 'FTP' },
      { tracking, requestPermission, notifyStatus },
    );
    expect(notifyStatus).toHaveBeenCalledTimes(2);
    expect(await db.trackedPages.count()).toBe(0);
  });

  it('skips due checks without crawl permission and checks once permission is granted', async () => {
    const db = makeDb();
    const tracking = new TrackingService(db);
    currentHtml = makePageHtml('权限页面', BASE_PARAGRAPHS);
    const quick = await tracking.trackPageQuickly({ url: 'http://watch.example.com/perm', title: '权限页面' });
    await db.trackedPages.update(quick.page.id!, { nextCheckAt: Date.now() - 1000 });

    crawlGranted = false;
    expect(await tracking.checkDuePages(5)).toEqual([]);
    expect(fetchCalls).toHaveLength(0);
    expect((await db.trackedPages.get(quick.page.id!))?.lastStatus).toBe('never');

    crawlGranted = true;
    const outcomes = await tracking.checkDuePages(5);
    expect(outcomes).toHaveLength(1);
    expect(outcomes[0]?.status).toBe('unchanged');
    expect((await db.trackedPages.get(quick.page.id!))?.lastStatus).toBe('ok');
  });
});

describe('Incremental detection, cancellation safety and notifications', () => {
  it('uses ETag/Last-Modified conditional requests, skips full snapshots on 304 and notifies on important changes', async () => {
    const db = makeDb();
    const tracking = new TrackingService(db);
    currentHtml = makePageHtml('版本公告', BASE_PARAGRAPHS);
    currentEtag = '"v1"';

    const quick = await tracking.trackPageQuickly({ url: 'http://watch.example.com/release', title: '版本公告' });
    const baseline = await tracking.checkTrackedPage(quick.page.id!);
    expect(baseline.status).toBe('unchanged');
    expect(fetchCalls).toHaveLength(1);
    expect(fetchCalls[0]!.headers['If-None-Match']).toBeUndefined();
    const saved = await db.trackedPages.get(quick.page.id!);
    expect(saved?.httpEtag).toBe('"v1"');
    expect(saved?.httpLastModified).toBe(currentLastModified);
    expect(await db.pageSnapshots.count()).toBe(1);

    const notModified = await tracking.checkTrackedPage(quick.page.id!);
    expect(notModified).toMatchObject({ status: 'unchanged' });
    expect(fetchCalls).toHaveLength(2);
    expect(fetchCalls[1]!.headers['If-None-Match']).toBe('"v1"');
    expect(fetchCalls[1]!.headers['If-Modified-Since']).toBe(currentLastModified);
    expect(await db.pageSnapshots.count()).toBe(1);
    expect(await db.pageUpdates.count()).toBe(0);

    currentHtml = makePageHtml('版本公告', [
      ...BASE_PARAGRAPHS,
      '重大升级：全新分布式索引已经上线，支持离线向量检索与自动增量同步能力。',
    ]);
    currentEtag = '"v2"';
    const notified: PageUpdateRecord[] = [];
    const changed = await tracking.checkTrackedPage(quick.page.id!, (_page, update) => {
      notified.push(update);
    });
    expect(changed).toMatchObject({ status: 'changed', important: true, notified: true });
    expect(fetchCalls).toHaveLength(3);
    expect(fetchCalls[2]!.headers['If-None-Match']).toBe('"v1"');
    expect(notified).toHaveLength(1);
    expect((await db.trackedPages.get(quick.page.id!))?.httpEtag).toBe('"v2"');
    expect(await db.pageSnapshots.count()).toBe(2);
    expect(await db.pageUpdates.count()).toBe(1);
  });

  it('does not resurrect or write updates when tracking is cancelled during an in-flight check', async () => {
    const db = makeDb();
    const tracking = new TrackingService(db);
    currentHtml = makePageHtml('竞态页面', BASE_PARAGRAPHS);
    const quick = await tracking.trackPageQuickly({ url: 'http://watch.example.com/race', title: '竞态页面' });
    await tracking.checkTrackedPage(quick.page.id!);
    expect(await db.pageSnapshots.count()).toBe(1);

    let releaseFetch!: () => void;
    fetchGate = new Promise<void>((resolve) => {
      releaseFetch = resolve;
    });
    currentHtml = makePageHtml('竞态页面', [
      ...BASE_PARAGRAPHS,
      '重大升级：全新分布式索引已经上线，支持离线向量检索与自动增量同步能力。',
    ]);
    currentEtag = '"v2"';
    const notifier = vi.fn();
    const pending = tracking.checkTrackedPage(quick.page.id!, notifier);
    await vi.waitFor(() => {
      expect(fetchCalls).toHaveLength(2);
    });

    await tracking.removeTrackedPage(quick.page.id!);
    releaseFetch();
    const outcome = await pending;
    expect(outcome.status).toBe('error');
    expect(await db.trackedPages.count()).toBe(0);
    expect(await db.pageUpdates.count()).toBe(0);
    expect(await db.pageSnapshots.count()).toBe(0);
    expect(notifier).not.toHaveBeenCalled();

    const lateWrite = await tracking.repository.savePageUpdateAndTrackedPage(
      { ...quick.page, id: quick.page.id!, changeCount: 1 },
      {
        trackedPageId: quick.page.id!,
        url: quick.page.url,
        title: quick.page.title,
        summary: '迟到更新',
        changedAt: Date.now(),
        read: false,
      },
    );
    expect(lateWrite).toBeNull();
    expect(await db.trackedPages.count()).toBe(0);
  });

  it('sends clickable status notifications pointing to the following panel', async () => {
    await sendTrackStatusNotification('started', '示例页面标题');
    expect(notificationsCreated).toHaveLength(1);
    const created = notificationsCreated[0]!;
    expect(created.id).toContain('wm_track_status_');
    expect(String(created.options.title)).toContain('已加入跟踪');
    expect(String(created.options.title)).toContain('示例页面标题');
    expect(String(created.options.message)).toContain('发现重要变化');
    expect(created.options.isClickable).toBe(true);
    const map = sessionStore[NOTIFICATION_URLS_KEY] as Record<string, string>;
    expect(Object.values(map)).toContain('chrome-extension://test/manager.html#/discover?tab=following');

    await sendTrackStatusNotification('failed', '坏页面', { error: 'HTTP 500' });
    expect(notificationsCreated).toHaveLength(2);
    expect(String(notificationsCreated[1]!.options.message)).toContain('HTTP 500');
  });

  it('keeps HTTP validators when parsing discover backups', () => {
    const parsed = parseDiscoverBackup({
      favorites: [],
      feeds: [],
      trackedPages: [
        {
          url: 'https://example.com/page',
          title: '示例页面',
          domain: 'example.com',
          intervalMinutes: 60,
          enabled: true,
          lastCheckedAt: 1000,
          nextCheckAt: 2000,
          lastContentHash: 'hash',
          lastContentText: 'text',
          lastStatus: 'ok',
          httpEtag: '"abc"',
          httpLastModified: 'Wed, 01 Jan 2026 00:00:00 GMT',
          changeCount: 1,
          createdAt: 1000,
          updatedAt: 1000,
        },
      ],
    });
    expect(parsed?.trackedPages[0]).toMatchObject({
      httpEtag: '"abc"',
      httpLastModified: 'Wed, 01 Jan 2026 00:00:00 GMT',
    });
  });
});
