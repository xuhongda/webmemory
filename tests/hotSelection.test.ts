import { describe, expect, it } from 'vitest';
import { cutHotHead, assignFamilies, pickHotMidRange, type HotCandidate } from '../analysis/hotSelection';
import { resolveTopicFamily } from '../analysis/topicFamilies';
import { RANKING_PROFILE } from '../analysis/rankingProfile';

const NOW = 1_770_000_000_000;

function hot(rank: number, title: string, platform: 'zhihu' | 'weibo' = 'zhihu'): HotCandidate {
  return {
    platform,
    externalId: `${platform}-${rank}`,
    url: `https://example.com/${platform}/${rank}`,
    title,
    rank,
    crawledAt: NOW - 3_600_000,
  };
}

describe('hot list middle range selection', () => {
  it('drops the head of the leaderboard only when an explicit cutoff is given', () => {
    const items = Array.from({ length: 12 }, (_, i) => hot(i + 1, `话题 ${i + 1}`));
    expect(cutHotHead(items, 8).map((item) => item.rank)).toEqual([9, 10, 11, 12]);
    // 默认不再切头：公共头部允许进池
    expect(cutHotHead(items)).toHaveLength(12);
  });

  it('lets the hottest head entries in, capped per platform instead of blanket-banned', () => {
    const items = Array.from({ length: 30 }, (_, i) => hot(i + 1, `热点话题 ${i + 1} 号`, 'zhihu'));
    // 标题刻意拉开避免近似去重，让候选足够多
    const varied = items.map((item, i) => ({
      ...item,
      title: `${['大模型芯片', '高考志愿', '城市通勤', '开源软件', '新能源电池'][i % 5]}最新进展第${i + 1}期观察`,
    }));
    const picked = pickHotMidRange(varied, { limit: 12, confidence: 0.1, now: NOW });
    const headEntries = picked.filter((item) => item.rank <= 8);
    expect(headEntries.length).toBeGreaterThan(0);
    expect(headEntries.length).toBeLessThanOrEqual(RANKING_PROFILE.hot.headTopPerPlatform);
    expect(picked.length).toBeGreaterThan(headEntries.length);
  });

  it('assigns families from titles so diversity can be enforced', () => {
    const [tagged] = assignFamilies([hot(9, '大模型推理成本继续下降')]);
    expect(tagged!.family).toBe('AI与编程');
    expect(resolveTopicFamily('高考志愿填报指南')).toBe('教育学习');
    expect(resolveTopicFamily('某地暴雨导致地铁停运')).toBe('社会民生');
  });

  it('keeps entertainment tastes but still drops casualties and explicit blocks', () => {
    const items = [
      hot(9, '某明星官宣恋情'),
      hot(10, '景区坠亡事故通报'),
      hot(11, '国产大模型发布新版本'),
    ];
    // 默认不再硬砍娱乐题材，但伤亡关键词仍拦；显式传入 blockedFamilies 时尊重调用方选择
    expect(pickHotMidRange(items, { limit: 5, confidence: 0.1, now: NOW }).map((item) => item.title).sort())
      .toEqual(['国产大模型发布新版本', '某明星官宣恋情']);
    expect(pickHotMidRange(items, { limit: 5, confidence: 0.1, blockedFamilies: ['娱乐明星'], now: NOW }).map((item) => item.title)).toEqual(['国产大模型发布新版本']);
  });

  it('uses one family per round so a single topic cannot flood the pool', () => {
    const items = [
      hot(9, '大模型价格战'),
      hot(10, '开源模型评测'),
      hot(11, 'AI 芯片出货'),
      hot(12, '高考录取线公布'),
    ];
    const picked = pickHotMidRange(items, { limit: 2, confidence: 0.1, now: NOW });
    expect(picked).toHaveLength(2);
    expect(new Set(picked.map((item) => item.family)).size).toBe(2);
  });

  it('does not drop low-relevance hot topics once the profile is established, only orders them later', () => {
    const items = [hot(9, '大模型价格战'), hot(10, '高考录取线公布')];
    const relevanceOf = (item: HotCandidate) => (item.title.includes('大模型') ? 0.5 : 0);
    expect(pickHotMidRange(items, { limit: 5, confidence: 0.1, relevanceOf, now: NOW })).toHaveLength(2);
    const established = pickHotMidRange(items, { limit: 5, confidence: 0.8, relevanceOf, now: NOW });
    expect(established.map((item) => item.title)).toEqual(['大模型价格战', '高考录取线公布']);
  });

  it('does not cap unrelated topics that all fall into the generic other bucket together', () => {
    const others: HotCandidate[] = Array.from({ length: 20 }, (_, i) => ({
      ...hot(i + 1, `话题${i + 1}`),
      family: '其他' as const,
    }));
    const picked = pickHotMidRange(others, { limit: 24, confidence: 0.8, now: NOW });
    expect(picked.length).toBeGreaterThan(12);
  });

  it('drops stale leaderboard entries instead of resurfacing yesterday list', () => {
    const stale: HotCandidate = { ...hot(9, '昨天的热搜'), crawledAt: NOW - 40 * 3_600_000 };
    expect(pickHotMidRange([stale], { limit: 5, confidence: 0.1, now: NOW })).toHaveLength(0);
  });

  it('dedupes the same topic appearing on two platforms', () => {
    const items = [hot(9, '国产大模型发布新版本', 'zhihu'), hot(12, '国产大模型发布新版本', 'weibo')];
    expect(pickHotMidRange(items, { limit: 5, confidence: 0.1, now: NOW })).toHaveLength(1);
  });
});
