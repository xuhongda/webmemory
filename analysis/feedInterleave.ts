import { RANKING_PROFILE } from './rankingProfile';

/**
 * 把热点按配额掺进主池：配额在这里执行，界面层不再做任何「最多几条热点」的补丁，
 * 这样克制是结构性的，换皮、加卡片样式都不会把比例弄丢。
 */
export interface InterleaveOptions<T> {
  batchSize?: number;
  /** 每批最多掺几条热点；默认按 share 算出。 */
  maxHotPerBatch?: number;
  /**
   * 每批同一平台最多几条；默认两个上限取小：
   * 额度的一半（任何单平台都不该占掉半批），以及额度按「池内实际平台数」摊平后的份额。
   * 三家平台同时有货时单平台自动降到三分之一，两家时仍然是各半。
   */
  maxPerPlatformPerBatch?: number;
  /** 池里总共有几个平台；缺省按实际出现的平台数推断。 */
  platformSlots?: number;
  platformOf?: (item: T) => string | undefined;
}

/**
 * 一批里应掺入的热点条数。
 * share 是「热点在一屏里的占比」，而主池一批有 `batchSize` 条，
 * 因此热点条数 = batchSize × share / (1 - share)：要五成就是一比一，要一成五就是每 12 条给 2 条。
 * （此前直接用 batchSize × share，冷启动实际只兑出三分之一，配额被悄悄打了折。）
 */
export function resolveHotBudget(batchSize: number, share: number): number {
  const size = Math.max(1, Math.floor(batchSize));
  const ratio = Number.isFinite(share) ? Math.max(0, Math.min(1, share)) : 0;
  if (ratio <= 0) return 0;
  if (ratio >= 1) return size;
  const budget = Math.round((size * ratio) / (1 - ratio));
  return Math.max(0, Math.min(size, budget));
}

function weaveBatch<T>(main: T[], hot: T[]): T[] {
  if (hot.length === 0) return main;
  if (main.length === 0) return hot;
  const result: T[] = [];
  const gap = (main.length + 1) / (hot.length + 1);
  let mainIndex = 0;
  for (let i = 0; i < hot.length; i += 1) {
    const target = Math.round((i + 1) * gap);
    while (mainIndex < target && mainIndex < main.length) {
      result.push(main[mainIndex]!);
      mainIndex += 1;
    }
    result.push(hot[i]!);
  }
  while (mainIndex < main.length) {
    result.push(main[mainIndex]!);
    mainIndex += 1;
  }
  return result;
}

export function interleaveFeed<T>(
  main: readonly T[],
  hot: readonly T[],
  share: number,
  options: InterleaveOptions<T> = {},
): T[] {
  const batchSize = options.batchSize ?? RANKING_PROFILE.interleave.batchSize;
  const budget = Math.max(0, options.maxHotPerBatch ?? resolveHotBudget(batchSize, share));
  const platformOf = options.platformOf ?? (() => undefined);
  const slots =
    options.platformSlots ??
    new Set(hot.map((item) => platformOf(item)).filter((id): id is string => Boolean(id))).size;
  const halfCap = Math.ceil(budget * RANKING_PROFILE.interleave.platformCapRatio);
  const evenCap = Math.ceil(budget / Math.max(1, slots));
  // 均摊算出 1 时保底 2：平台一多（5 家），若每家每批只准 1 条，抖音/小红书很容易被挤出这一屏。
  const platformCap = Math.max(
    1,
    options.maxPerPlatformPerBatch ?? Math.max(RANKING_PROFILE.interleave.minPlatformCap, Math.min(halfCap, evenCap)),
  );

  const pool = [...hot];
  const takeForBatch = (): T[] => {
    const picked: T[] = [];
    const platformCounts = new Map<string, number>();
    while (picked.length < budget && pool.length > 0) {
      // 优先取「本批还没怎么用过」的平台：两个平台各半，而不是按池内顺序被第一家抢满。
      let bestIndex = -1;
      let bestUsed = Number.POSITIVE_INFINITY;
      for (let i = 0; i < pool.length; i += 1) {
        // 平台未知时不做同源限制，否则所有条目会被当成同一个平台而被一刀切掉。
        const platform = platformOf(pool[i]!);
        const used = platform ? platformCounts.get(platform) ?? 0 : 0;
        if (platform && used >= platformCap) continue;
        if (used < bestUsed) {
          bestUsed = used;
          bestIndex = i;
          if (used === 0) break;
        }
      }
      if (bestIndex < 0) break;
      const [item] = pool.splice(bestIndex, 1);
      const platform = platformOf(item!);
      if (platform) platformCounts.set(platform, (platformCounts.get(platform) ?? 0) + 1);
      picked.push(item!);
    }
    return picked;
  };

  const result: T[] = [];
  for (let start = 0; start < main.length; start += batchSize) {
    const batch = main.slice(start, start + batchSize);
    result.push(...weaveBatch(batch, takeForBatch()));
  }
  // 主池已经见底：不再继续灌热点，留一句自然收尾，避免整页只剩热榜搬运。
  if (result.length === 0 && pool.length > 0) return pool.slice(0, batchSize);
  return result;
}
