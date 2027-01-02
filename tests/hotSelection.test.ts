import { describe, expect, it } from 'vitest';
import { cutHotHead, assignFamilies, pickHotMidRange, type HotCandidate } from '../analysis/hotSelection';
import { resolveTopicFamily } from '../analysis/topicFamilies';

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
  it('drops the head of the leaderboard, which is identical for everybody', () => {
    const items = Array.from({ length: 12 }, (_, i) => hot(i + 1, `话题 ${i + 1}`));
    const kept = cutHotHead(items, 8);
    expect(kept.map((item) => item.rank)).toEqual([9, 10, 11, 12]);
  });

  it('assigns families from titles so diversity can be enforced', () => {
    const [tagged] = assignFamilies([hot(9, '大模型推理成本继续下降')]);
    expect(tagged!.family).toBe('AI与编程');
    expect(resolveTopicFamily('高考志愿填报指南')).toBe('教育学习');
    expect(resolveTopicFamily('某地暴雨导致地铁停运')).toBe('社会民生');
  });

  it('filters entertainment and casualties before they reach the feed', () => {
    const items = [
      hot(9, '某明星官宣恋情'),
      hot(10, '景区坠亡事故通报'),
      hot(11, '国产大模型发布新版本'),
    ];
    const picked = pickHotMidRange(items, { limit: 5, confidence: 0.1, now: NOW });
    expect(picked.map((item) => item.title)).toEqual(['国产大模型发布新版本']);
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

  it('tightens the relevance gate once the profile is established', () => {
    const items = [hot(9, '大模型价格战'), hot(10, '高考录取线公布')];
    const relevanceOf = (item: HotCandidate) => (item.title.includes('大模型') ? 0.5 : 0);
    // 冷启动：广谱条目也能进
    expect(pickHotMidRange(items, { limit: 5, confidence: 0.1, relevanceOf, now: NOW })).toHaveLength(2);
    // 稳定期：只留相关性达标的
    const strict = pickHotMidRange(items, { limit: 5, confidence: 0.8, relevanceOf, now: NOW });
    expect(strict.map((item) => item.title)).toEqual(['大模型价格战']);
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
