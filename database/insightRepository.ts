import type { DigestRecord, TopicBundle, TopicPageRecord, TopicRecord, TopicStatus } from '../types';
import { database, type WebMemoryDatabase } from './db';

export interface DerivedTopicInput {
  topic: Omit<TopicRecord, 'id' | 'createdAt' | 'updatedAt'> & { id?: number; createdAt?: number };
  pages: Array<Omit<TopicPageRecord, 'id' | 'topicId' | 'updatedAt'>>;
}

export interface DerivedSnapshotInput {
  topics: DerivedTopicInput[];
  digest: Omit<DigestRecord, 'id' | 'createdAt'> & { createdAt?: number };
}

export class InsightRepository {
  constructor(private readonly db: WebMemoryDatabase = database) {}

  async replaceSnapshot(input: DerivedSnapshotInput): Promise<Map<string, number>> {
    const now = Date.now();
    return this.db.transaction('rw', [this.db.topics, this.db.topicPages, this.db.digests], async () => {
      await this.db.topics.clear();
      await this.db.topicPages.clear();
      const topicRows: TopicRecord[] = input.topics.map(({ topic }) => ({
        ...topic,
        createdAt: topic.createdAt ?? now,
        updatedAt: now,
      }));
      await this.db.topics.bulkPut(topicRows);
      const allTopics = await this.db.topics.toArray();
      const idByKey = new Map(allTopics.map((row) => [row.key, row.id!]));

      const pageRows: TopicPageRecord[] = [];
      for (const item of input.topics) {
        const topicId = idByKey.get(item.topic.key);
        if (!topicId) continue;
        for (const page of item.pages) {
          pageRows.push({ ...page, topicId, updatedAt: now });
        }
      }
      if (pageRows.length > 0) await this.db.topicPages.bulkPut(pageRows);

      const existingDigest = await this.db.digests
        .where('[type+periodKey]')
        .equals([input.digest.type, input.digest.periodKey])
        .first();
      await this.db.digests.put({
        ...input.digest,
        id: existingDigest?.id,
        createdAt: input.digest.createdAt ?? now,
      });
      return idByKey;
    });
  }

  async listTopics(includeArchived = false): Promise<TopicRecord[]> {
    const rows = await this.db.topics.orderBy('heatScore').reverse().toArray();
    return includeArchived ? rows : rows.filter((row) => row.status !== 'archived');
  }

  async listAllTopics(): Promise<TopicRecord[]> {
    return this.db.topics.toArray();
  }

  async getTopicById(id: number): Promise<TopicRecord | undefined> {
    return this.db.topics.get(id);
  }

  async listPagesByTopic(topicId: number): Promise<TopicPageRecord[]> {
    const pages = await this.db.topicPages.where('topicId').equals(topicId).toArray();
    return pages.sort((a, b) => Number(a.isSearchPage) - Number(b.isSearchPage) || b.valueScore - a.valueScore || b.lastVisitTime - a.lastVisitTime);
  }

  async listBundles(includeArchived = true): Promise<TopicBundle[]> {
    const [topics, pages] = await Promise.all([
      this.listTopics(includeArchived),
      this.db.topicPages.toArray(),
    ]);
    const byTopic = new Map<number, TopicPageRecord[]>();
    for (const page of pages) {
      const list = byTopic.get(page.topicId) ?? [];
      list.push(page);
      byTopic.set(page.topicId, list);
    }
    for (const list of byTopic.values()) {
      list.sort((a, b) => Number(a.isSearchPage) - Number(b.isSearchPage) || b.valueScore - a.valueScore);
    }
    return topics
      .map((topic) => ({ topic, pages: topic.id ? byTopic.get(topic.id) ?? [] : [] }))
      .sort((a, b) => b.topic.heatScore - a.topic.heatScore || b.topic.lastActiveAt - a.topic.lastActiveAt);
  }

  async updateTopic(
    id: number,
    patch: { title?: string; goalNote?: string; status?: TopicStatus },
  ): Promise<TopicRecord> {
    const existing = await this.db.topics.get(id);
    if (!existing) throw new Error('主题不存在或已被重新分析。');
    const updated: TopicRecord = {
      ...existing,
      title: patch.title !== undefined ? patch.title.trim().slice(0, 60) || existing.title : existing.title,
      isCustomTitle: patch.title !== undefined ? Boolean(patch.title.trim()) : existing.isCustomTitle,
      goalNote: patch.goalNote !== undefined ? patch.goalNote.trim().slice(0, 500) : existing.goalNote,
      status: patch.status ?? existing.status,
      updatedAt: Date.now(),
    };
    await this.db.topics.put(updated);
    return updated;
  }

  async deleteTopicGrouping(id: number): Promise<void> {
    await this.db.transaction('rw', [this.db.topics, this.db.topicPages], async () => {
      await this.db.topics.delete(id);
      await this.db.topicPages.where('topicId').equals(id).delete();
    });
  }

  async getDigest(type: 'daily' | 'weekly', periodKey: string): Promise<DigestRecord | undefined> {
    return this.db.digests.where('[type+periodKey]').equals([type, periodKey]).first();
  }

  async clearDerived(): Promise<void> {
    await this.db.transaction('rw', [this.db.topics, this.db.topicPages, this.db.digests], async () => {
      await this.db.topics.clear();
      await this.db.topicPages.clear();
      await this.db.digests.clear();
    });
  }
}
