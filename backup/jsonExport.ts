import type { DiscoverBackup, ExportPayload, HistoryRecord, InsightsBackup } from '../types';
import { DATABASE_SCHEMA_VERSION } from '../database/db';

export interface JsonExportArtifact {
  blob: Blob;
  payloadInfo: Omit<ExportPayload, 'records'> & { records: HistoryRecord[] };
}

export async function buildJsonExportBlob(
  records: HistoryRecord[],
  onProgress?: (percent: number, message: string) => void,
  now = new Date(),
  insights?: InsightsBackup,
  discover?: DiscoverBackup,
): Promise<JsonExportArtifact> {
  onProgress?.(5, '正在准备导出元数据…');
  const meta = {
    app: 'WebMemory' as const,
    formatVersion: 1 as const,
    exportedAt: now.toISOString(),
    exportedAtTimestamp: now.getTime(),
    recordCount: records.length,
    schemaVersion: DATABASE_SCHEMA_VERSION,
  };

  onProgress?.(15, `正在序列化 ${records.length} 条记录…`);
  const insightsPart = insights ? `,"insights":${JSON.stringify(insights)}` : '';
  const discoverPart = discover ? `,"discover":${JSON.stringify(discover)}` : '';
  const parts: string[] = [`${JSON.stringify(meta).slice(0, -1)}${insightsPart}${discoverPart},"records":[`];
  const chunkSize = 500;
  for (let start = 0; start < records.length; start += chunkSize) {
    const slice = records.slice(start, start + chunkSize);
    const serialized = slice.map((record) => JSON.stringify(record)).join(',');
    if (start > 0 && serialized) parts.push(',');
    parts.push(serialized);
    const percent = 15 + Math.round(((start + slice.length) / Math.max(records.length, 1)) * 65);
    onProgress?.(percent, `正在序列化记录 ${Math.min(start + chunkSize, records.length)} / ${records.length}`);
    if (start % 2000 === 0) await new Promise((resolve) => setTimeout(resolve, 0));
  }
  parts.push(']}');
  onProgress?.(85, 'JSON 数据生成完成');
  return {
    blob: new Blob(parts, { type: 'application/json;charset=utf-8' }),
    payloadInfo: {
      ...meta,
      ...(insights ? { insights } : {}),
      ...(discover ? { discover } : {}),
      records,
    },
  };
}
