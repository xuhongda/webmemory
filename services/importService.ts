import type { ImportMode, ImportResult, ValidatedImport } from '../types';
import { historyService, type HistoryService } from './historyService';
import { insightService, type InsightService } from './insightService';
import { DiscoveryRepository } from '../database/discoveryRepository';
import { database } from '../database/db';
import { validateAndPreviewImport } from '../backup/importValidator';

export class ImportService {
  private readonly discoverRepository: DiscoveryRepository;

  constructor(
    private readonly service: HistoryService = historyService,
    private readonly insights: InsightService = insightService,
    discoverRepository?: DiscoveryRepository,
  ) {
    this.discoverRepository = discoverRepository ?? new DiscoveryRepository(database);
  }

  async previewFile(file: File): Promise<ValidatedImport> {
    const validated = await validateAndPreviewImport(file, file.name);
    const overlapWithExisting = await this.service.countByUrls(validated.records.map((record) => record.url));
    return {
      preview: { ...validated.preview, overlapWithExisting },
      records: validated.records,
      ...(validated.insights ? { insights: validated.insights } : {}),
      ...(validated.discover ? { discover: validated.discover } : {}),
    };
  }

  async commit(validated: ValidatedImport, mode: ImportMode, applyExclusions = false): Promise<ImportResult> {
    const hasRecords = validated.records.length > 0;
    if (!hasRecords && !validated.discover && !validated.insights) {
      throw new Error('没有可导入的有效记录，数据库未被修改。');
    }
    let result: ImportResult = { imported: 0, merged: 0, skipped: 0, mode };
    if (hasRecords) {
      result = await this.service.importAtomic([...validated.records], mode, { applyExclusions });
    }
    if (validated.insights) {
      await this.insights.applyBackup(validated.insights, mode);
    }
    if (validated.discover) {
      await this.discoverRepository.mergeDiscoverBackup(validated.discover);
    }
    return result;
  }
}

export const importService = new ImportService();
