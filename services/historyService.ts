import type {
  AppSettings,
  HistoryInput,
  HistoryQuery,
  HistoryRecord,
  HistoryStats,
  ImportMode,
  ImportResult,
  PagedResult,
} from '../types';
import { HistoryRepository, type UpsertOptions } from '../database/historyRepository';
import { SettingsRepository } from '../database/settingsRepository';
import { type WebMemoryDatabase, database } from '../database/db';
import type { CollectorStore } from '../collectors/historyCollector';
import { notifyDataChanged } from '../utils/events';

export class HistoryService implements CollectorStore {
  readonly repository: HistoryRepository;
  readonly settingsRepository: SettingsRepository;

  constructor(
    historyRepository = new HistoryRepository(),
    settingsRepository = new SettingsRepository(),
  ) {
    this.repository = historyRepository;
    this.settingsRepository = settingsRepository;
  }

  async getSettings(): Promise<AppSettings> {
    return this.settingsRepository.getAppSettings();
  }

  async updateSettings(patch: Partial<AppSettings>): Promise<AppSettings> {
    return this.settingsRepository.updateAppSettings(patch);
  }

  async upsertBatch(records: HistoryInput[], options?: UpsertOptions): Promise<{ added: number; updated: number }> {
    const result = await this.repository.upsertBatch(records, options);
    if (result.added > 0 || result.updated > 0) notifyDataChanged('upsert');
    return result;
  }

  async list(query?: HistoryQuery): Promise<PagedResult<HistoryRecord>> {
    return this.repository.query(query);
  }

  async getAll(): Promise<HistoryRecord[]> {
    return this.repository.getAll();
  }

  async getRecentSince(sinceTs: number, maxRecords?: number): Promise<HistoryRecord[]> {
    return this.repository.getRecentSince(sinceTs, maxRecords);
  }

  async addDwellTime(url: string, deltaMs: number): Promise<boolean> {
    const changed = await this.repository.addDwellTime(url, deltaMs);
    if (changed) notifyDataChanged('dwell');
    return changed;
  }

  async iterateAll(
    onBatch: (records: HistoryRecord[], processed: number) => Promise<void> | void,
    batchSize?: number,
  ): Promise<number> {
    return this.repository.iterateAll(onBatch, batchSize);
  }

  async getDomains(): Promise<string[]> {
    return this.repository.getDomains();
  }

  async getDomainSummary(limit = 8): Promise<Array<{ domain: string; count: number }>> {
    return this.repository.getDomainSummary(limit);
  }

  async getStats(): Promise<HistoryStats> {
    return this.repository.getStats();
  }

  async countByUrls(urls: string[]): Promise<number> {
    return this.repository.countByUrls(urls);
  }

  async deleteByIds(ids: number[]): Promise<number> {
    const deleted = await this.repository.deleteByIds(ids);
    if (deleted > 0) notifyDataChanged('delete');
    return deleted;
  }

  async getByIds(ids: number[]): Promise<HistoryRecord[]> {
    return this.repository.getByIds(ids);
  }

  /** 按筛选条件删除，返回删除条数。 */
  async deleteByQuery(query: HistoryQuery): Promise<number> {
    const deleted = await this.repository.deleteByQuery(query);
    if (deleted > 0) notifyDataChanged('delete');
    return deleted;
  }

  /** 撤销删除：把先前取出的完整记录写回本地库。 */
  async restoreRecords(records: HistoryRecord[]): Promise<number> {
    const restored = await this.repository.restoreRecords(records);
    if (restored > 0) notifyDataChanged('restore');
    return restored;
  }

  async clearAll(): Promise<void> {
    await this.repository.clearAll();
    notifyDataChanged('clear');
  }

  async importAtomic(
    records: HistoryInput[],
    mode: ImportMode,
    options: { applyExclusions?: boolean } = {},
  ): Promise<ImportResult> {
    const excludedDomains = options.applyExclusions === false ? [] : (await this.getSettings()).excludedDomains;
    const result = await this.repository.importAtomic(records, mode, excludedDomains);
    notifyDataChanged('import');
    return result;
  }

  getDatabaseInfo() {
    return this.repository.getDatabaseInfo();
  }
}

export function createServicesForDatabase(db: WebMemoryDatabase = database): HistoryService {
  return new HistoryService(new HistoryRepository(db), new SettingsRepository(db));
}

export const historyService = createServicesForDatabase(database);
