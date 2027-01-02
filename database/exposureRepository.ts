import type { PageExposureRecord } from '../types';
import { database, type WebMemoryDatabase } from './db';

/**
 * 平台曝光的落库层：一个 canonical URL 一条，按 lastSeenAt 增量更新，不重复占空间。
 * 只保存标题、一句摘要与封面地址，绝不保存正文或图片本体。
 */
export class ExposureRepository {
  constructor(private readonly db: WebMemoryDatabase = database) {}

  async getByCanonical(canonicalUrl: string): Promise<PageExposureRecord | undefined> {
    return this.db.pageExposures.where('canonicalUrl').equals(canonicalUrl).first();
  }

  async upsert(input: Omit<PageExposureRecord, 'id'>): Promise<PageExposureRecord> {
    return this.db.transaction('rw', this.db.pageExposures, async () => {
      const existing = await this.getByCanonical(input.canonicalUrl);
      const row: PageExposureRecord = {
        ...existing,
        ...input,
        id: existing?.id,
        firstSeenAt: existing?.firstSeenAt ?? input.firstSeenAt,
        visitCount: Math.max(existing?.visitCount ?? 0, input.visitCount),
        dwellMs: Math.max(existing?.dwellMs ?? 0, input.dwellMs),
      };
      await this.db.pageExposures.put(row);
      return row;
    });
  }

  /** 命中已知曝光时只更新「最近一次看到」，不为重复浏览再抓一次页面。 */
  async touch(canonicalUrl: string, at: number, dwellMs: number): Promise<boolean> {
    return this.db.transaction('rw', this.db.pageExposures, async () => {
      const existing = await this.getByCanonical(canonicalUrl);
      if (!existing) return false;
      await this.db.pageExposures.put({
        ...existing,
        lastSeenAt: Math.max(existing.lastSeenAt, at),
        visitCount: existing.visitCount + 1,
        dwellMs: Math.max(existing.dwellMs, dwellMs),
      });
      return true;
    });
  }

  async listRecent(sinceTs: number, limit = 200): Promise<PageExposureRecord[]> {
    const rows = await this.db.pageExposures.where('lastSeenAt').aboveOrEqual(sinceTs).toArray();
    return rows.sort((a, b) => b.lastSeenAt - a.lastSeenAt).slice(0, Math.max(1, limit));
  }

  async countSince(sinceTs: number): Promise<number> {
    return this.db.pageExposures.where('lastSeenAt').aboveOrEqual(sinceTs).count();
  }

  async countAll(): Promise<number> {
    return this.db.pageExposures.count();
  }

  async pruneBefore(cutoff: number): Promise<number> {
    return this.db.pageExposures.where('lastSeenAt').below(cutoff).delete();
  }
}
