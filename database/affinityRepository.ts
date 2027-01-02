import type { FeedAffinityRecord } from '../types';
import { nextFamilyAffinity, resolveAffinityWeight, type Consumption } from '../analysis/consumption';
import { database, type WebMemoryDatabase } from './db';

/**
 * 题材家族亲和度：把「读完了/秒退」转成 0.7–1.3 的权重，参与排序但不当主信号。
 * 权重带 TTL，过期即回中性，避免一次误点长期压死一个题材。
 */
export class AffinityRepository {
  constructor(private readonly db: WebMemoryDatabase = database) {}

  async listAll(): Promise<FeedAffinityRecord[]> {
    return this.db.feedAffinities.toArray();
  }

  /** 直接给出可用权重表（已剔除过期项），排序时不必再判 TTL。 */
  async loadWeights(now = Date.now()): Promise<Record<string, number>> {
    const rows = await this.listAll();
    const weights: Record<string, number> = {};
    for (const row of rows) {
      const weight = resolveAffinityWeight(row, now);
      if (weight !== 1) weights[row.family] = weight;
    }
    return weights;
  }

  async get(family: string): Promise<FeedAffinityRecord | undefined> {
    return this.db.feedAffinities.where('family').equals(family).first();
  }

  async record(family: string, signal: Consumption, now = Date.now()): Promise<number> {
    const trimmed = family.trim();
    if (!trimmed || signal === 'skip') {
      const existing = trimmed ? await this.get(trimmed) : undefined;
      return existing ? resolveAffinityWeight(existing, now) : 1;
    }
    return this.db.transaction('rw', this.db.feedAffinities, async () => {
      const existing = await this.get(trimmed);
      const base = existing ? resolveAffinityWeight(existing, now) : 1;
      const update = nextFamilyAffinity(base, signal, now);
      await this.db.feedAffinities.put({
        id: existing?.id,
        family: trimmed,
        weight: update.weight,
        updatedAt: now,
        ...(update.expiresAt !== undefined ? { expiresAt: update.expiresAt } : {}),
      });
      return update.weight;
    });
  }
}
