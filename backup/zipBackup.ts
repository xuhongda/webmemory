import { ZipWriter, BlobWriter, TextReader, configure } from '@zip.js/zip.js';
import type { DatabaseBackupInfo, BackupManifest, DiscoverBackup, HistoryRecord, InsightsBackup } from '../types';
import { DATABASE_NAME, DATABASE_SCHEMA_VERSION, DEXIE_LIBRARY_VERSION } from '../database/db';
import { buildJsonExportBlob } from './jsonExport';
import { sha256Hex } from './checksum';

// Avoid blob-worker creation inside extension pages with strict MV3 CSP.
configure({ useWebWorkers: false });

export interface DerivedTableCounts {
  topics?: number;
  topicPages?: number;
  digests?: number;
  feeds?: number;
  recommendations?: number;
  trackedPages?: number;
  pageUpdates?: number;
  favorites?: number;
  pageSnapshots?: number;
}

export interface ZipBackupInput {
  records: HistoryRecord[];
  settingsRecordCount: number;
  fileName: string;
  now?: Date;
  insights?: InsightsBackup;
  discover?: DiscoverBackup;
  derivedTableCounts?: DerivedTableCounts;
}

export async function buildZipBackupBlob(
  input: ZipBackupInput,
  onProgress?: (percent: number, message: string) => void,
): Promise<{ blob: Blob; manifest: BackupManifest; databaseInfo: DatabaseBackupInfo }> {
  const now = input.now ?? new Date();
  onProgress?.(5, '正在生成完整 JSON 数据…');
  const jsonArtifact = await buildJsonExportBlob(
    input.records,
    (percent, message) => {
      onProgress?.(5 + Math.round((percent / 100) * 35), message);
    },
    now,
    input.insights,
    input.discover,
  );

  const jsonText = await jsonArtifact.blob.text();
  onProgress?.(42, '正在计算备份数据 SHA-256 校验值…');
  const checksum = await sha256Hex(jsonText);
  const totalVisits = input.records.reduce((sum, record) => sum + record.visitCount, 0);

  const manifest: BackupManifest = {
    app: 'WebMemory',
    backupVersion: 1,
    createdAt: now.toISOString(),
    databaseName: DATABASE_NAME,
    databaseSchemaVersion: DATABASE_SCHEMA_VERSION,
    dexieVersion: DEXIE_LIBRARY_VERSION,
    fileName: input.fileName,
    recordCount: input.records.length,
    totalVisits,
    dataSha256: checksum,
    files: {
      data: 'data.json',
      databaseInfo: 'database-info.json',
    },
  };

  const databaseInfo: DatabaseBackupInfo = {
    databaseName: DATABASE_NAME,
    schemaVersion: DATABASE_SCHEMA_VERSION,
    tables: {
      history: { count: input.records.length },
      settings: { count: input.settingsRecordCount },
      topics: { count: input.derivedTableCounts?.topics ?? 0 },
      topicPages: { count: input.derivedTableCounts?.topicPages ?? 0 },
      digests: { count: input.derivedTableCounts?.digests ?? 0 },
      feeds: { count: input.derivedTableCounts?.feeds ?? 0 },
      recommendations: { count: input.derivedTableCounts?.recommendations ?? 0 },
      trackedPages: { count: input.derivedTableCounts?.trackedPages ?? 0 },
      pageUpdates: { count: input.derivedTableCounts?.pageUpdates ?? 0 },
      favorites: { count: input.derivedTableCounts?.favorites ?? 0 },
      pageSnapshots: { count: input.derivedTableCounts?.pageSnapshots ?? 0 },
    },
    exportedAt: now.toISOString(),
    checksumAlgorithm: 'SHA-256',
    dataChecksum: checksum,
  };

  onProgress?.(48, '正在创建 ZIP 压缩包…');
  const writer = new ZipWriter(new BlobWriter('application/zip'));
  try {
    await writer.add('data.json', new TextReader(jsonText), { level: 6 });
    onProgress?.(78, '正在写入备份清单 manifest.json…');
    await writer.add('manifest.json', new TextReader(JSON.stringify(manifest, null, 2)), { level: 6 });
    onProgress?.(86, '正在写入数据库信息 database-info.json…');
    await writer.add('database-info.json', new TextReader(JSON.stringify(databaseInfo, null, 2)), { level: 6 });
    onProgress?.(94, '正在压缩并完成 ZIP 归档…');
    const blob = (await writer.close()) as Blob;
    if (!(blob instanceof Blob)) throw new Error('ZIP 生成未返回有效的二进制数据。');
    onProgress?.(100, 'ZIP 备份包已生成');
    return { blob, manifest, databaseInfo };
  } catch (error) {
    try {
      await writer.close();
    } catch {
      // Ignore cleanup errors after a failed archive.
    }
    throw new Error(`ZIP 备份打包失败：${error instanceof Error ? error.message : String(error)}`);
  }
}
