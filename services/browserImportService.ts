import { createChromeHistorySource, createHistoryCollector, type CollectSummary, type ImportOptions } from '../collectors/historyCollector';
import { historyService } from './historyService';
import { notifyDataChanged } from '../utils/events';

const collector = createHistoryCollector(createChromeHistorySource(), historyService);

export async function importBrowserHistory(days: number | null, options: ImportOptions = {}): Promise<CollectSummary> {
  const result = await collector.importBrowserHistory({ days, onProgress: options.onProgress, signal: options.signal });
  if (result.added > 0 || result.updated > 0) notifyDataChanged('manual-history-import');
  return result;
}
