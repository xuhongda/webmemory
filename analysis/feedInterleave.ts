/**
 * 把热点按配额掺进主池：配额在这里执行，界面层不再做任何「最多几条热点」的补丁，
 * 这样克制是结构性的，换皮、加卡片样式都不会把比例弄丢。
 */
export interface InterleaveOptions<T> {
  batchSize?: number;
  /** 每批最多掺几条热点；默认按 share 算出。 */
  maxHotPerBatch?: number;
  /**
   * 每批同一平台最多几条；默认取热点额度的**一半**——
   * 任何单个平台都不该占掉这批热点的大半。只有两个平台而 share 为 0.5 时，
   * 「一半」正好让两家各占 3 条，冷启动的五成热点才真的能落地。
   */
  maxPerPlatformPerBatch?: number;
  platformOf?: (item: T) => string | undefined;
}

/** 一批里应掺入的热点条数：四舍五入但至少给 0，且不超过一批容量。 */
export function resolveHotBudget(batchSize: number, share: number): number {
  const size = Math.max(1, Math.floor(batchSize));
  const ratio = Number.isFinite(share) ? Math.max(0, Math.min(1, share)) : 0;
  return Math.max(0, Math.min(size, Math.round(size * ratio)));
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
  const batchSize = options.batchSize ?? 12;
  const budget = Math.max(0, options.maxHotPerBatch ?? resolveHotBudget(batchSize, share));
  const platformCap = Math.max(1, options.maxPerPlatformPerBatch ?? Math.ceil(budget / 2));
  const platformOf = options.platformOf ?? (() => undefined);

  const pool = [...hot];
  const takeForBatch = (): T[] => {
    const picked: T[] = [];
    const platformCounts = new Map<string, number>();
    for (let i = 0; i < pool.length && picked.length < budget; i += 1) {
      const item = pool[i]!;
      // 平台未知时不做同源限制，否则所有条目会被当成同一个平台而被一刀切掉。
      const platform = platformOf(item);
      if (platform) {
        const used = platformCounts.get(platform) ?? 0;
        if (used >= platformCap) continue;
        platformCounts.set(platform, used + 1);
      }
      picked.push(item);
      pool.splice(i, 1);
      i -= 1;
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
