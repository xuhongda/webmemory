import type { InterestProfile } from './interestProfile';

export interface SeedSource {
  url: string;
  siteUrl: string;
  title: string;
  /** 这个源主要覆盖的题材词，用于和用户的兴趣画像做匹配。第一个词作为“题材家族”。 */
  tags: string[];
}

function profileQuery(profile: InterestProfile): string {
  const parts: string[] = [];
  for (const topic of profile.topicVectors.slice(0, 10)) {
    parts.push(topic.title);
    parts.push(
      ...Object.entries(topic.vector)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 12)
        .map(([term]) => term),
    );
  }
  const terms = Object.entries(profile.termWeights)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 20)
    .map(([term]) => term);
  parts.push(...terms);
  return parts.join(' ').toLowerCase();
}

/**
 * 首次没有可订阅的来源时，按用户自己的兴趣画像挑兜底源，而不是所有人同一份清单：
 * 命中用户关心题材的源优先，再按题材家族“每类先取一个”铺开，最后才补第二个。
 * 画像为空（全新安装、还没浏览记录）时退化为按家族均衡的通用组合。
 */
export function selectSeedSources(
  profile: InterestProfile | null,
  candidates: readonly SeedSource[],
  limit = 6,
): SeedSource[] {
  if (candidates.length === 0 || limit <= 0) return [];
  const query = profile ? profileQuery(profile) : '';

  const scored = candidates.map((source, index) => {
    const tags = source.tags ?? [];
    const hits = tags.filter((tag) => tag && query.includes(tag.toLowerCase())).length;
    return { source, index, hits, family: tags[0] ?? source.title };
  });

  const byScore = [...scored].sort((a, b) => b.hits - a.hits || a.index - b.index);
  const picked: SeedSource[] = [];
  const familyCount = new Map<string, number>();
  const take = (item: (typeof scored)[number]) => {
    if (picked.length >= limit) return;
    const used = familyCount.get(item.family) ?? 0;
    if (used >= 2) return;
    picked.push(item.source);
    familyCount.set(item.family, used + 1);
  };

  // 第一轮：每个题材家族先取最匹配的一个，保证第一次就有多种题材。
  const seenFamily = new Set<string>();
  for (const item of byScore) {
    if (seenFamily.has(item.family)) continue;
    seenFamily.add(item.family);
    take(item);
  }
  // 第二轮：还有名额时再补各家族的第二个源。
  for (const item of byScore) take(item);

  return picked;
}
