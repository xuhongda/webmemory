import { describe, expect, it, vi } from 'vitest';
import { buildJsonExportBlob } from '../backup/jsonExport';
import { getExportFileName, writeToSaveTarget } from '../backup/fileSave';
import type { HistoryRecord } from '../types';

function makeRecords(count: number): HistoryRecord[] {
  return Array.from({ length: count }, (_, index) => ({
    id: index + 1,
    url: `https://example.com/page/${index}`,
    title: `Page ${index} "quoted"`,
    domain: 'example.com',
    firstVisitTime: 1700000000000 + index,
    lastVisitTime: 1700000100000 + index,
    visitCount: index + 1,
    createdAt: 1700000000000,
    updatedAt: 1700000200000,
  }));
}

describe('JSON export', () => {
  it('creates filenames with export date and time', () => {
    const date = new Date(2026, 11, 31, 9, 8, 7);
    expect(getExportFileName('json', date)).toBe('WebMemory_backup_2026-12-31_09-08-07.json');
    expect(getExportFileName('zip', date)).toBe('WebMemory_backup_2026-12-31_09-08-07.zip');
  });

  it('exports metadata and all records as valid JSON across chunks', async () => {
    const records = makeRecords(1305);
    const progress: number[] = [];
    const result = await buildJsonExportBlob(records, (percent) => progress.push(percent), new Date('2026-12-31T10:00:00.000Z'));
    expect(result.blob.size).toBeGreaterThan(1000);
    const text = await result.blob.text();
    const parsed = JSON.parse(text) as { app: string; formatVersion: number; recordCount: number; schemaVersion: number; exportedAt: string; records: HistoryRecord[] };
    expect(parsed.app).toBe('WebMemory');
    expect(parsed.formatVersion).toBe(1);
    expect(parsed.recordCount).toBe(1305);
    expect(parsed.schemaVersion).toBe(5);
    expect(parsed.exportedAt).toBe('2026-12-31T10:00:00.000Z');
    expect(parsed.records).toHaveLength(1305);
    expect(parsed.records[1304]?.title).toBe('Page 1304 "quoted"');
    expect(progress.at(-1)).toBe(85);
  });

  it('embeds optional insights metadata in JSON exports while keeping streamed JSON valid', async () => {
    const records = makeRecords(3);
    const insights = {
      topicMeta: [
        { key: 'topic-1', keywords: ['milvus', '向量'], title: '向量库调研', isCustomTitle: true, goalNote: '比较索引', status: 'paused' as const },
      ],
      urlFeedback: { 'https://example.com/page/0': 'up' as const },
      dismissedTopicKeys: ['old-topic'],
    };
    const plain = await buildJsonExportBlob(records, undefined, new Date('2026-12-31T10:00:00.000Z'));
    expect(JSON.parse(await plain.blob.text()).insights).toBeUndefined();

    const result = await buildJsonExportBlob(records, undefined, new Date('2026-12-31T10:00:00.000Z'), insights);
    const parsed = JSON.parse(await result.blob.text()) as { insights: unknown; records: HistoryRecord[]; recordCount: number };
    expect(parsed.insights).toEqual(insights);
    expect(parsed.records).toHaveLength(3);
    expect(parsed.recordCount).toBe(3);
    expect(result.payloadInfo.insights).toEqual(insights);
  });

  it('passes dated filename and saveAs option to chrome.downloads fallback', async () => {
    const downloadMock = vi.fn().mockResolvedValue(42);
    (globalThis as Record<string, unknown>).chrome = { downloads: { download: downloadMock } };
    vi.stubGlobal('URL', { ...URL, createObjectURL: () => 'blob:test', revokeObjectURL: vi.fn() });
    try {
      const result = await writeToSaveTarget({ kind: 'download' }, new Blob(['{}']), 'WebMemory_backup_2026-12-31.json');
      expect(result).toEqual({ method: 'downloads', fileName: 'WebMemory_backup_2026-12-31.json' });
      expect(downloadMock).toHaveBeenCalledWith(expect.objectContaining({ filename: 'WebMemory_backup_2026-12-31.json', saveAs: true }));
    } finally {
      delete (globalThis as Record<string, unknown>).chrome;
      vi.unstubAllGlobals();
    }
  });
});
