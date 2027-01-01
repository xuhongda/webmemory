export type BackupFormat = 'json' | 'zip';

export class ExportCancelledError extends Error {
  constructor(message = '已取消保存导出文件。') {
    super(message);
    this.name = 'ExportCancelledError';
  }
}

export function isExportCancelled(error: unknown): boolean {
  return error instanceof ExportCancelledError || (error instanceof DOMException && error.name === 'AbortError');
}

interface WritableHandleLike {
  name?: string;
  createWritable(): Promise<{
    write(data: Blob): Promise<void>;
    close(): Promise<void>;
  }>;
}

interface SavePickerWindow extends Window {
  showSaveFilePicker?: (options: {
    suggestedName: string;
    types?: Array<{ description: string; accept: Record<string, string[]> }>;
  }) => Promise<WritableHandleLike>;
}

export type SaveTarget =
  | { kind: 'handle'; handle: WritableHandleLike }
  | { kind: 'download' };

export function getExportFileName(format: BackupFormat, date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  const stamp = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}_${pad(date.getHours())}-${pad(date.getMinutes())}-${pad(date.getSeconds())}`;
  return `WebMemory_backup_${stamp}.${format}`;
}

/**
 * Must be invoked synchronously inside a user click handler before heavy async work,
 * so the browser's transient user activation is still valid for showSaveFilePicker.
 */
export async function chooseSaveTarget(fileName: string, format: BackupFormat): Promise<SaveTarget> {
  if (typeof window === 'undefined') return { kind: 'download' };
  const picker = (window as SavePickerWindow).showSaveFilePicker;
  if (!picker) return { kind: 'download' };

  try {
    const handle = await picker.call(window, {
      suggestedName: fileName,
      types: [
        {
          description: format === 'json' ? 'WebMemory JSON 备份' : 'WebMemory ZIP 完整备份',
          accept: format === 'json' ? { 'application/json': ['.json'] } : { 'application/zip': ['.zip'] },
        },
      ],
    });
    return { kind: 'handle', handle };
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') {
      throw new ExportCancelledError();
    }
    // Some embedded contexts block the File System Access API; use Chrome downloads instead.
    return { kind: 'download' };
  }
}

async function saveViaChromeDownloads(blob: Blob, fileName: string): Promise<string> {
  const objectUrl = URL.createObjectURL(blob);
  try {
    if (typeof chrome !== 'undefined' && chrome.downloads?.download) {
      await chrome.downloads.download({
        url: objectUrl,
        filename: fileName,
        saveAs: true,
        conflictAction: 'uniquify',
      });
      return fileName;
    }
    const anchor = document.createElement('a');
    anchor.href = objectUrl;
    anchor.download = fileName;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    return fileName;
  } finally {
    setTimeout(() => URL.revokeObjectURL(objectUrl), 60_000);
  }
}

export async function writeToSaveTarget(
  target: SaveTarget,
  blob: Blob,
  fallbackFileName: string,
): Promise<{ method: 'file-system-access' | 'downloads'; fileName: string }> {
  try {
    if (target.kind === 'handle') {
      const writable = await target.handle.createWritable();
      await writable.write(blob);
      await writable.close();
      return { method: 'file-system-access', fileName: target.handle.name || fallbackFileName };
    }
    const savedName = await saveViaChromeDownloads(blob, fallbackFileName);
    return { method: 'downloads', fileName: savedName };
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw new ExportCancelledError();
    throw new Error(`写入导出文件失败：${error instanceof Error ? error.message : String(error)}`);
  }
}
