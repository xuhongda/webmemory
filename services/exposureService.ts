import type { PageExposureRecord, PlatformExplorationId } from '../types';
import type { ScoredCandidate } from '../analysis/discoveryScoring';
import { scoreTextRelevance } from '../analysis/discoveryScoring';
import type { InterestProfile } from '../analysis/interestProfile';
import { canonicalizeUrl } from '../analysis/canonical';
import { EXPLORATION_PLATFORMS } from '../analysis/platformExploration';
import { fetchTextResource } from '../collectors/webCrawler';
import { ExposureRepository } from '../database/exposureRepository';
import { HistoryRepository } from '../database/historyRepository';
import { SettingsRepository } from '../database/settingsRepository';
import { database, type WebMemoryDatabase } from '../database/db';
import { hasCrawlPermissions } from './permissionService';
import { getDomainFromUrl } from '../utils/url';
import { getLocalDayKey } from '../utils/date';
import { classifyReturningInterest } from '../analysis/consumption';

/**
 * 本地采集：用户真正打开过的平台内容，只在他访问时抓一次公开元信息（og 卡片），
 * 不带 Cookie、不解析正文、不下载图片。它替代的是「逆向平台签名」这条高风险路线。
 */
const MIN_INTERVAL_MS = 1_500;
const DAILY_CAP = 300;
const REVISIT_WINDOW_MS = 30 * 86_400_000;
const LOGIN_WALL_WINDOW_MS = 7 * 86_400_000;
const RETENTION_MS = 90 * 86_400_000;
const LOCAL_CANDIDATE_WINDOW_MS = 14 * 86_400_000;
const LOCAL_CANDIDATE_LIMIT = 12;
/** 秒退的内容 7 天内不再推：当时不对口味，不等于永远不感兴趣。 */
const SKIPPED_RETRY_MS = 7 * 86_400_000;
/** 现取真实停留时要扫的浏览记录条数上限。 */
const LOCAL_HISTORY_SCAN = 5_000;

const DAILY_COUNTER_KEY = 'exposureDailyCounterV1';

const PLATFORM_LABELS: Record<PlatformExplorationId | 'other', string> = {
  xiaohongshu: '小红书',
  douyin: '抖音',
  bilibili: '哔哩哔哩',
  zhihu: '知乎',
  weibo: '微博',
  other: '网页',
};

/** 各平台「内容页」的路径特征：首页、搜索页、个人主页都不采，只采具体一篇。 */
const CONTENT_PATH_RULES: Record<PlatformExplorationId, RegExp> = {
  zhihu: /\/(question\/\d+|p\/\d+|answer\/\d+)(\/|$)/,
  douyin: /\/video\/\d+/,
  xiaohongshu: /\/(explore|discovery\/item)\/[0-9a-zA-Z]{8,}/,
  bilibili: /\/video\/(BV[0-9A-Za-z]+|av\d+)/,
  weibo: /\/(detail|status)\/\d+/,
};

const LOGIN_WALL_PATTERNS = [
  '登录后查看',
  '请先登录',
  '登录以查看',
  '登录后可查看',
  '打开APP查看',
  '前往APP查看',
  '当前内容需要登录',
];

interface DailyCounter {
  day: string;
  count: number;
}

interface OpenGraphMeta {
  title: string;
  description: string;
  image: string;
  author: string;
}

function extractMetaTags(html: string): Map<string, string> {
  const map = new Map<string, string>();
  const metaPattern = /<meta\b[^>]*>/gi;
  const tags = html.match(metaPattern) ?? [];
  for (const tag of tags.slice(0, 200)) {
    const keyMatch = tag.match(/(?:property|name)\s*=\s*["']([^"']+)["']/i);
    const contentMatch = tag.match(/content\s*=\s*["']([^"']*)["']/i);
    if (!keyMatch || !contentMatch) continue;
    const key = keyMatch[1]!.toLowerCase();
    const value = contentMatch[1]!.trim();
    if (key && value && !map.has(key)) map.set(key, value);
  }
  return map;
}

function decodeEntities(value: string): string {
  return value
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ');
}

function cleanText(value: string, limit: number): string {
  return decodeEntities(value).replace(/\s+/g, ' ').trim().slice(0, limit);
}

/** 导出给单测用：og 元信息解析是采集质量的关键，需要能离线验证。 */
export function parseOpenGraph(html: string): OpenGraphMeta {
  const meta = extractMetaTags(html);
  const titleTag = html.match(/<title\b[^>]*>([\s\S]{0,200}?)<\/title>/i)?.[1] ?? '';
  return {
    title: cleanText(meta.get('og:title') ?? meta.get('twitter:title') ?? titleTag, 120),
    description: cleanText(meta.get('og:description') ?? meta.get('description') ?? '', 120),
    image: meta.get('og:image') ?? meta.get('twitter:image') ?? '',
    author: cleanText(meta.get('article:author') ?? meta.get('og:site_name') ?? '', 40),
  };
}

function hasLoginWall(html: string, meta: OpenGraphMeta): boolean {
  if (meta.title && meta.description) return false;
  const head = html.slice(0, 20_000);
  return LOGIN_WALL_PATTERNS.some((pattern) => head.includes(pattern));
}

export function resolvePlatform(url: string): PlatformExplorationId | null {
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
  for (const platform of EXPLORATION_PLATFORMS) {
    if (platform.domains.some((domain) => host === domain || host.endsWith(`.${domain}`))) {
      return platform.id;
    }
  }
  return null;
}

export function isPlatformContentUrl(platform: PlatformExplorationId, url: string): boolean {
  try {
    return CONTENT_PATH_RULES[platform].test(new URL(url).pathname);
  } catch {
    return false;
  }
}

export class ExposureService {
  private readonly exposures: ExposureRepository;
  private readonly history: HistoryRepository;
  private readonly settings: SettingsRepository;
  private queue: Promise<void> = Promise.resolve();
  private lastRunAt = 0;
  private prunedOn: string | null = null;

  constructor(private readonly db: WebMemoryDatabase = database) {
    this.exposures = new ExposureRepository(db);
    this.history = new HistoryRepository(db);
    this.settings = new SettingsRepository(db);
  }

  /** 由后台在每次访问后调用；内部串行、限速、限日额，失败一律吞掉。 */
  enqueue(url: string, title = ''): Promise<void> {
    const platform = resolvePlatform(url);
    if (!platform || !isPlatformContentUrl(platform, url)) return Promise.resolve();
    const run = this.queue.then(() => this.collect(url, platform, title)).catch(() => undefined);
    this.queue = run;
    return run;
  }

  private async waitForSlot(): Promise<void> {
    const gap = this.lastRunAt + MIN_INTERVAL_MS - Date.now();
    if (gap > 0) await new Promise((resolve) => setTimeout(resolve, gap));
    this.lastRunAt = Date.now();
  }

  private async takeDailySlot(): Promise<boolean> {
    const today = getLocalDayKey(Date.now());
    const counter = await this.settings.getValue<DailyCounter>(DAILY_COUNTER_KEY, { day: today, count: 0 });
    const count = counter.day === today ? counter.count : 0;
    if (count >= DAILY_CAP) return false;
    await this.settings.setValue<DailyCounter>(DAILY_COUNTER_KEY, { day: today, count: count + 1 });
    return true;
  }

  private async pruneIfNeeded(): Promise<void> {
    const today = getLocalDayKey(Date.now());
    if (this.prunedOn === today) return;
    this.prunedOn = today;
    await this.exposures.pruneBefore(Date.now() - RETENTION_MS);
  }

  private async readDwell(url: string): Promise<number> {
    const record = await this.history.getByUrl(url);
    return record?.totalDwellMs ?? 0;
  }

  /**
   * 一次性把近期浏览记录的停留时长读成 canonical → ms 的映射。
   * 页面曝光表里存的是「入库那一刻」的快照（那时通常还是 0），
   * 真实阅读结果要等注意力心跳结算才写进浏览记录，所以判定时必须现取。
   */
  private async readLiveDwell(sinceTs: number, scanLimit: number): Promise<Map<string, number>> {
    const map = new Map<string, number>();
    const records = await this.history.getRecentSince(sinceTs, scanLimit);
    for (const record of records) {
      const key = canonicalizeUrl(record.url);
      const dwell = record.totalDwellMs ?? 0;
      if (dwell > (map.get(key) ?? 0)) map.set(key, dwell);
    }
    return map;
  }

  private async collect(url: string, platform: PlatformExplorationId, fallbackTitle: string): Promise<void> {
    if (!(await hasCrawlPermissions())) return;
    const now = Date.now();
    const canonicalUrl = canonicalizeUrl(url);
    const dwellMs = await this.readDwell(url);
    const existing = await this.exposures.getByCanonical(canonicalUrl);

    if (existing) {
      const fresh = now - existing.lastSeenAt < REVISIT_WINDOW_MS;
      if (existing.status === 'login-wall' && now - existing.lastSeenAt < LOGIN_WALL_WINDOW_MS) return;
      if (fresh) {
        await this.exposures.touch(canonicalUrl, now, dwellMs);
        return;
      }
    }

    if (!(await this.takeDailySlot())) return;
    await this.waitForSlot();
    await this.pruneIfNeeded();

    let meta: OpenGraphMeta = { title: '', description: '', image: '', author: '' };
    let status: PageExposureRecord['status'] = 'ok';
    try {
      const html = await fetchTextResource(url, {
        timeoutMs: 8_000,
        maxBytes: 800_000,
        accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5',
      });
      meta = parseOpenGraph(html);
      if (hasLoginWall(html, meta)) status = 'login-wall';
      else if (!meta.title && !fallbackTitle) status = 'empty';
    } catch {
      status = 'empty';
    }

    const title = meta.title || cleanText(fallbackTitle, 120);
    if (!title) {
      if (status === 'ok') status = 'empty';
    }

    await this.exposures.upsert({
      url,
      canonicalUrl,
      platform,
      title,
      summary: meta.description,
      ...(meta.image ? { imageUrl: meta.image } : {}),
      ...(meta.author ? { authorName: meta.author } : {}),
      visitCount: 1,
      dwellMs,
      firstSeenAt: existing?.firstSeenAt ?? now,
      lastSeenAt: now,
      extraction: meta.title ? 'og' : 'title-only',
      status,
    });
  }

  /**
   * 「上次没读完」的本地候选：这类内容用户已经用点击证明过兴趣，
   * 因此不再套相关性门槛，只做去重、限量。
   * 三档判定：读完的不再推（重复），秒退的 7 天内不推（骚扰），
   * 只有中间那一档是真的「没读完」，也就是用户会愿意接着看的那一批。
   */
  async listLocalCandidates(
    profile: InterestProfile,
    limit = LOCAL_CANDIDATE_LIMIT,
    now = Date.now(),
  ): Promise<ScoredCandidate[]> {
    const rows = await this.exposures.listRecent(now - LOCAL_CANDIDATE_WINDOW_MS, 200);
    const liveDwell = await this.readLiveDwell(now - LOCAL_CANDIDATE_WINDOW_MS, LOCAL_HISTORY_SCAN).catch(
      () => new Map<string, number>(),
    );
    const picked: ScoredCandidate[] = [];
    for (const row of rows) {
      if (row.status !== 'ok') continue;
      if (!row.title || row.title.length < 6) continue;
      const dwellMs = Math.max(row.dwellMs, liveDwell.get(canonicalizeUrl(row.url)) ?? 0);
      const interest = classifyReturningInterest(dwellMs);
      if (interest === 'finished') continue;
      if (interest === 'skipped' && now - row.lastSeenAt < SKIPPED_RETRY_MS) continue;
      const relevance = Math.max(0, Math.min(1, scoreTextRelevance(row.title, row.summary, profile)));
      picked.push({
        externalId: `local_${row.canonicalUrl.length}_${row.id ?? 0}`,
        url: row.url,
        title: row.title,
        summary: row.summary,
        sourceTitle: PLATFORM_LABELS[row.platform] ?? '网页',
        sourceDomain: getDomainFromUrl(row.url),
        publishedAt: row.lastSeenAt,
        sourceType: 'local',
        score: Math.max(0, Math.min(100, Math.round(38 + relevance * 40))),
        relevance: Math.round(relevance * 100),
        reasons: [`你上次在${PLATFORM_LABELS[row.platform] ?? '网页'}没读完，接着看`],
        family: undefined,
        ...(row.imageUrl ? { imageUrl: row.imageUrl } : {}),
      });
      if (picked.length >= limit) break;
    }
    return picked;
  }

  async listExposures(limit = 50): Promise<PageExposureRecord[]> {
    return this.exposures.listRecent(Date.now() - REVISIT_WINDOW_MS, limit);
  }

  async countExposures(): Promise<number> {
    return this.exposures.countAll();
  }
}

export const exposureService = new ExposureService();
