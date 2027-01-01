import type { ImportMode, ImportResult, ValidatedImport } from '../types';
import { historyService, type HistoryService } from './historyService';
import { insightService, type InsightService } from './insightService';
import { validateAndPreviewImport } from '../backup/importValidator';

export class ImportService {
  constructor(
    private readonly service: HistoryService = historyService,
    private readonly insights: InsightService = insightService,
  ) {}

  async previewFile(file: File): Promise<ValidatedImport> {
    const validated = await validateAndPreviewImport(file, file.name);
    const overlapWithExisting = await this.service.countByUrls(validated.records.map((record) => record.url));
    return {
      preview: { ...validated.preview, overlapWithExisting },
      records: validated.records,
      insights: validated.insights,
    };
  }

  async commit(validated: ValidatedImport, mode: ImportMode, applyExclusions = false): Promise<ImportResult> {
    if (validated.records.length === 0) {
      throw new Error('没有可导入的有效记录，数据库未被修改。');
    }
    const snapshotRecords = [...validated.records];
    const result = await this.service.importAtomic(snapshotRecords, mode, { applyExclusions });
    if (validated.insights) {
      await this.insights.applyBackup(validated.insights, mode);
    }
    return result;
  }

}

export const importService = new ImportService();
