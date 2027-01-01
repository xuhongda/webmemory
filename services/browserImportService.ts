import { createChromeHistorySource, createHistoryCollector, type CollectSummary } from '../collectors/historyCollector';
import { historyService } from './historyService';
import { notifyDataChanged } from '../utils/events';

const collector = createHistoryCollector(createChromeHistorySource(), historyService);

export async function importBrowserHistory(days: number | null): Promise<CollectSummary> {
  const result = await collector.importBrowserHistory({ days });
  if (result.added > 0 || result.updated > 0) notifyDataChanged('manual-history-import');
  return result;
}
