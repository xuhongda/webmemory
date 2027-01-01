/**
 * 把“探索卡”（抖音、小红书这类抓不到内容的站）按固定节奏插进内容流。
 *
 * 位置只取决于条目自身序号，不取决于当前渲染了多少条：
 * 续载更多条目时，已经出现过的探索卡位置不会变，不会在末尾堆成一排。
 */
export interface MixedFeedEntry<TItem, TPlatform> {
  key: string;
  item?: TItem;
  platform?: TPlatform;
}

export interface MixedFeedOptions<TItem> {
  /** 每多少条内容之后插一张探索卡，默认 4。 */
  every?: number;
  /** 整条流是否已经滑到底；只有到底时才会把没露过面的探索卡补在末尾。 */
  exhausted?: boolean;
  keyOfItem?: (item: TItem) => string;
}

export function buildMixedFeed<TItem extends { externalId: string }, TPlatform extends { id: string }>(
  items: readonly TItem[],
  platforms: readonly TPlatform[],
  options: MixedFeedOptions<TItem> = {},
): MixedFeedEntry<TItem, TPlatform>[] {
  const every = Math.max(1, Math.floor(options.every ?? 4));
  const keyOfItem = options.keyOfItem ?? ((item: TItem) => `item-${item.externalId}`);
  const entries: MixedFeedEntry<TItem, TPlatform>[] = [];
  let next = 0;

  // 没有内容时不单独吐探索卡：空态另有自己的入口区。
  if (!items.length) return entries;

  items.forEach((item, index) => {
    entries.push({ key: keyOfItem(item), item });
    const platform = platforms[next];
    if (platform && (index + 1) % every === 0) {
      entries.push({ key: `platform-${platform.id}`, platform });
      next += 1;
    }
  });

  if (options.exhausted) {
    while (next < platforms.length) {
      const platform = platforms[next];
      if (!platform) break;
      entries.push({ key: `platform-${platform.id}`, platform });
      next += 1;
    }
  }

  return entries;
}
