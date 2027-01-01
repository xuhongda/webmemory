import type { HistorySearchItem, HistoryCollector } from './historyCollector';

/**
 * MV3 service workers may be suspended as soon as event callbacks and queued microtasks drain.
 * Never debounce with setTimeout here: serialize immediate IndexedDB work and follow it with
 * chrome.history reconciliation so worker activity tracking stays alive until writes complete.
 */
export function createLiveVisitQueue(
  collector: Pick<HistoryCollector, 'recordItems'> & Partial<Pick<HistoryCollector, 'syncIncremental'>>,
) {
  const pending: HistorySearchItem[] = [];
  let processingPromise: Promise<void> | null = null;

  const clearError = async () => {
    if (typeof chrome !== 'undefined' && chrome.storage?.local) {
      const state = await chrome.storage.local.get('lastCollectorError');
      if (state.lastCollectorError) await chrome.storage.local.remove(['lastCollectorError', 'lastCollectorErrorAt']);
    }
  };

  const recordFailure = (error: unknown) => {
    console.error('[WebMemory] Failed to persist history visit:', error);
    if (typeof chrome !== 'undefined' && chrome.storage?.local) {
      void chrome.storage.local.set({
        lastCollectorError: error instanceof Error ? `${error.name}: ${error.message}` : String(error),
        lastCollectorErrorAt: Date.now(),
      });
    }
  };

  const runLoop = (): Promise<void> => {
    if (processingPromise) return processingPromise;
    processingPromise = (async () => {
      try {
        while (true) {
          while (pending.length > 0) {
            const batch = pending.splice(0, 50);
            await collector.recordItems(batch);
          }
          // Reconcile with history.search immediately (no timer) to pick up titles
          // that were not yet available when onVisited fired.
          if (collector.syncIncremental) await collector.syncIncremental();
          if (pending.length === 0) break;
        }
        await clearError();
      } catch (error) {
        recordFailure(error);
      } finally {
        processingPromise = null;
        if (pending.length > 0) void runLoop();
      }
    })();
    return processingPromise;
  };

  return {
    push(item: chrome.history.HistoryItem) {
      if (!item.url) return;
      pending.push({
        url: item.url,
        title: item.title,
        lastVisitTime: item.lastVisitTime,
        visitCount: item.visitCount,
      });
      void runLoop();
    },
    async flush(): Promise<void> {
      while (processingPromise || pending.length > 0) {
        const active = runLoop();
        await active;
      }
    },
    dispose() {
      // Never cancel an active IndexedDB transaction mid-write.
    },
  };
}
