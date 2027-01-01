import type { ExportProgress, HistoryRecord } from '../types';
import { historyService, type HistoryService } from './historyService';
import { insightService, type InsightService } from './insightService';
import { buildJsonExportBlob } from '../backup/jsonExport';
import { chooseSaveTarget, getExportFileName, writeToSaveTarget, type SaveTarget } from '../backup/fileSave';
import { buildZipBackupBlob } from '../backup/zipBackup';
import { database } from '../database/db';

export interface ExportOutcome {
  fileName: string;
  method: 'file-system-access' | 'downloads';
  recordCount: number;
  byteSize: number;
}

export class ExportService {
  constructor(
    private readonly service: HistoryService = historyService,
    private readonly insights: InsightService = insightService,
  ) {}

  async chooseTarget(format: 'json' | 'zip'): Promise<SaveTarget> {
    const fileName = getExportFileName(format);
    return chooseSaveTarget(fileName, format);
  }

  private async collectRecords(onProgress?: (progress: ExportProgress) => void): Promise<HistoryRecord[]> {
    const records: HistoryRecord[] = [];
    const total = (await this.service.getStats()).totalRecords;
    await this.service.iterateAll(async (batch) => {
      records.push(...batch);
      const percent = 3 + Math.round((records.length / Math.max(total, 1)) * 35);
      onProgress?.({ phase: 'querying', percent, message: `正在读取记录 ${records.length} / ${total}` });
    });
    records.sort((a, b) => b.lastVisitTime - a.lastVisitTime);
    return records;
  }

  async exportJsonToTarget(target: SaveTarget, onProgress?: (progress: ExportProgress) => void): Promise<ExportOutcome> {
    const fileName = getExportFileName('json');
    try {
      onProgress?.({ phase: 'preparing', percent: 3, message: '正在读取本地记录…' });
      const records = await this.collectRecords(onProgress);
      const insights = await this.insights.exportBackup();
      const artifact = await buildJsonExportBlob(records, (percent, message) => {
        onProgress?.({ phase: 'querying', percent, message });
      }, undefined, insights);
      onProgress?.({ phase: 'saving', percent: 92, message: '正在写入目标位置…' });
      const saved = await writeToSaveTarget(target, artifact.blob, fileName);
      onProgress?.({ phase: 'done', percent: 100, message: `已导出 ${saved.fileName}` });
      return { fileName: saved.fileName, method: saved.method, recordCount: records.length, byteSize: artifact.blob.size };
    } catch (error) {
      onProgress?.({ phase: 'error', percent: 0, message: error instanceof Error ? error.message : String(error) });
      throw error;
    }
  }

  async exportZipToTarget(target: SaveTarget, onProgress?: (progress: ExportProgress) => void): Promise<ExportOutcome> {
    const fileName = getExportFileName('zip');
    try {
      onProgress?.({ phase: 'preparing', percent: 2, message: '正在读取本地记录…' });
      const records = await this.collectRecords(onProgress);
      onProgress?.({ phase: 'packaging', percent: 42, message: '正在生成 ZIP 完整备份…' });
      const [settingsRecordCount, topics, topicPages, digests, insights] = await Promise.all([
        database.settings.count(),
        database.topics.count(),
        database.topicPages.count(),
        database.digests.count(),
        this.insights.exportBackup(),
      ]);
      const artifact = await buildZipBackupBlob(
        {
          records,
          settingsRecordCount,
          fileName,
          insights,
          derivedTableCounts: { topics, topicPages, digests },
        },
        (percent, message) => onProgress?.({ phase: 'packaging', percent: 42 + Math.round((percent / 100) * 50), message }),
      );
      onProgress?.({ phase: 'saving', percent: 95, message: '正在保存 ZIP 备份文件…' });
      const saved = await writeToSaveTarget(target, artifact.blob, fileName);
      onProgress?.({ phase: 'done', percent: 100, message: `已导出 ${saved.fileName}` });
      return { fileName: saved.fileName, method: saved.method, recordCount: records.length, byteSize: artifact.blob.size };
    } catch (error) {
      onProgress?.({ phase: 'error', percent: 0, message: error instanceof Error ? error.message : String(error) });
      throw error;
    }
  }
}

export const exportService = new ExportService();
