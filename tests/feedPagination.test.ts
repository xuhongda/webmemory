import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import { WebMemoryDatabase } from '../database/db';
import { DiscoveryRepository } from '../database/discoveryRepository';
import { DiscoveryService } from '../services/discoveryService';
import { composeFeed, type ComposeCandidate } from '../analysis/feedComposition';
import type { InterestProfile } from '../analysis/interestProfile';
import type { RecommendationRecord } from '../types';

/**
 * 续页的存在理由：用户愿意往下滑就继续给，限制只能来自「确实没有新候选」。
 * 这组用例盯两件事：① 续页必须拿到没露过面的条目；② 全给过之后必须明确说「没了」。
 */

const dbs: WebMemoryDatabase[] = [];

function makeDb(name: string) {
  const db = new WebMemoryDatabase(`${name}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`);
  dbs.push(db);
  return db;
}

afterEach(async () => {
  await Promise.all(dbs.splice(0).map((db) => db.delete()));
});

function emptyProfile(): InterestProfile {
  return { termWeights: {}, negativeWeights: {}, topicVectors: [], unresolvedQueries: [], preferredDomains: {} };
}

// 用真实当下时间：入库那一步会按「21 天内」淘汰旧条目，写死一个过去的时间会被整批清掉。
const NOW = Date.now();
const DOMAINS = ['alpha.example.com', 'beta.example.org', 'gamma.example.net', 'delta.example.cn'];
/** 标题必须彼此不同：管线里的近似标题去重会把「第 N 篇：同一个说法」整批并掉，测出来的池子就不是真池子。 */
const TOPICS = [
  '向量检索增量索引', '本地大模型量化部署', '浏览器扩展清单权限', '初中物理浮力实验', '高铁通勤与房价',
  '光伏储能成本曲线', '分布式缓存一致性', '教师编制考试准备', '城市气候与湿度体感', '音频降噪与混响',
  '关系数据库分页', '前端路由懒加载', '降水与梅雨季节', '阅读器字体排版', '电池热管理设计',
  '开源许可证合规', '课堂提问设计', '字幕时间轴对齐', '县域人口流动', '显卡显存带宽',
  '包管理依赖冲突', '静态站点构建', '公路隧道通风', '古诗意象分析', '长视频分镜脚本',
  '家用净水滤芯', '可观测性埋点', '数据备份与校验', '英文分词停用词', '教材版本对照',
  '冷启动推荐排序', '边缘节点调度', '相机白平衡', '马拉松补给策略', '室内空气检测',
  '打印机耗材成本', '地铁换乘耗时', '仓储拣货路径', '气象雷达回波', '古典音乐配器',
];

function makeCandidate(index: number): ComposeCandidate {
  const domain = DOMAINS[index % DOMAINS.length]!;
  return {
    externalId: `paged_${index}`,
    url: `https://${domain}/posts/${index}`,
    title: `${TOPICS[index % TOPICS.length]} 的实践笔记 ${index}`,
    summary: `摘要 ${index}：${TOPICS[index % TOPICS.length]}`,
    sourceTitle: domain.split('.')[0]!,
    sourceDomain: domain,
    publishedAt: NOW - (index % 10) * 3_600_000,
    sourceType: 'rss',
    score: 60 + (index % 5),
    reasons: ['用例'],
  };
}

function composeArgs(candidates: ComposeCandidate[], exclude?: Set<string>) {
  return {
    stored: candidates,
    profile: emptyProfile(),
    knownCanonicalUrls: new Set<string>(),
    blockedTopicKeys: new Set<string>(),
    ...(exclude ? { excludeExternalIds: exclude } : {}),
    history: { pageCount: 0, topicCount: 0, dwellMs: 0 },
    now: NOW,
    poolLimit: 12,
  };
}

describe('信息流续页', () => {
  it('续页把上一批整批排除，不会把同一批重排后端回来', () => {
    const candidates = Array.from({ length: 40 }, (_, i) => makeCandidate(i));
    const first = composeFeed(composeArgs(candidates)).recommendations;
    expect(first.length).toBeGreaterThan(0);

    const firstIds = new Set(first.map((item) => item.externalId));
    const second = composeFeed(composeArgs(candidates, firstIds)).recommendations;
    expect(second.length).toBeGreaterThan(0);
    for (const item of second) expect(firstIds.has(item.externalId)).toBe(false);
  });

  it('服务层续页给出没露过面的候选，全部给过之后才报 exhausted', async () => {
    const db = makeDb('paged');
    const repository = new DiscoveryRepository(db);
    const service = new DiscoveryService(db);
    const rows: Omit<RecommendationRecord, 'id' | 'fetchedAt'>[] = Array.from({ length: 40 }, (_, i) => ({
      ...makeCandidate(i),
      discoveredAt: NOW,
    }));
    await repository.mergeScoredRecommendations(rows);

    const more = await service.loadMoreFeed({ limit: 12 });
    expect(more.exhausted).toBe(false);
    expect(more.items.length).toBeGreaterThan(0);
    const firstIds = more.items.map((item) => item.externalId);

    const next = await service.loadMoreFeed({ excludeExternalIds: firstIds, limit: 12 });
    expect(next.items.length).toBeGreaterThan(0);
    for (const item of next.items) expect(firstIds).not.toContain(item.externalId);

    const all = new Set([...firstIds, ...next.items.map((item) => item.externalId)]);
    const empty = await service.loadMoreFeed({ excludeExternalIds: [...all, ...rows.map((row) => row.externalId)], limit: 12 });
    expect(empty.items).toHaveLength(0);
    expect(empty.exhausted).toBe(true);
  });

  it('曝光只记第一次时间，次数逐次累加', async () => {
    const db = makeDb('shown');
    const repository = new DiscoveryRepository(db);
    await repository.mergeScoredRecommendations([
      { ...makeCandidate(1), discoveredAt: NOW },
      { ...makeCandidate(2), discoveredAt: NOW },
    ]);

    await repository.markRecommendationsShown(['paged_1'], NOW + 1_000);
    await repository.markRecommendationsShown(['paged_1'], NOW + 5_000);
    const [row] = await db.recommendations.where('externalId').equals('paged_1').toArray();
    expect(row?.shownAt).toBe(NOW + 1_000);
    expect(row?.shownCount).toBe(2);

    // 没露过面的条目不该凭空长出曝光字段。
    const untouched = await db.recommendations.where('externalId').equals('paged_2').first();
    expect(untouched?.shownAt).toBeUndefined();
  });
});
