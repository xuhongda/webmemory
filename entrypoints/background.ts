import { defineBackground } from 'wxt/utils/define-background';
import {
  createChromeHistorySource,
  createHistoryCollector,
  DEFAULT_INITIAL_IMPORT_DAYS,
  type CollectSummary,
} from '../collectors/historyCollector';
import { createLiveVisitQueue } from '../collectors/liveCollector';
import { createAttentionTracker } from '../collectors/attentionTracker';
import { historyService } from '../services/historyService';
import { insightService } from '../services/insightService';
import { trackingService } from '../services/trackingService';
import { discoveryService } from '../services/discoveryService';
import { exposureService } from '../services/exposureService';
import {
  TRACK_PAGE_MENU_ID,
  handleTrackPageMenuClick,
  setupTrackPageContextMenu,
} from '../services/contextMenuTracking';
import { notifyDataChanged } from '../utils/events';
import { NOTIFICATION_URLS_KEY, sendTrackedUpdateNotification } from '../utils/notifications';
import type { ExtensionMessage } from '../types';

const SYNC_ALARM = 'webmemory-history-sync';
const ATTENTION_ALARM = 'webmemory-attention-heartbeat';
const DISCOVERY_ALARM = 'webmemory-discovery-sync';

export function openManagerPage(route = ''): Promise<chrome.tabs.Tab> {
  const baseUrl = chrome.runtime.getURL('manager.html');
  return chrome.tabs.create({ url: route ? `${baseUrl}#/${route.replace(/^#?\/?/, '')}` : baseUrl });
}

export default defineBackground(() => {
  const collector = createHistoryCollector(createChromeHistorySource(), historyService);
  const liveQueue = createLiveVisitQueue(collector);
  const attentionTracker = createAttentionTracker({
    getSettings: () => historyService.getSettings(),
    addDwellTime: (url, deltaMs) => historyService.addDwellTime(url, deltaMs),
    storageArea: chrome.storage?.session ?? null,
  });
  attentionTracker.registerListeners();

  let syncChain: Promise<unknown> = Promise.resolve();

  const runExclusive = <T>(task: () => Promise<T>): Promise<T> => {
    const next = syncChain.then(task, task);
    syncChain = next.then(() => undefined, () => undefined);
    return next;
  };

  const msgText = (name: string, fallback: string) =>
    chrome.i18n?.getMessage ? chrome.i18n.getMessage(name) || fallback : fallback;

  const showErrorBadge = (error: unknown) => {
    console.error('[WebMemory] History collection error:', error);
    void chrome.action.setBadgeBackgroundColor({ color: '#dc2626' });
    void chrome.action.setBadgeText({ text: '!' });
    void chrome.action.setTitle({ title: `WebMemory ${msgText('collectionError', 'Collection error')}: ${error instanceof Error ? error.message : String(error)}` });
  };

  const clearErrorBadge = () => {
    void chrome.action.setBadgeText({ text: '' });
    void chrome.action.setTitle({ title: msgText('actionTitle', 'Open WebMemory') });
  };

  const runSync = (mode: 'initial' | 'incremental' | 'manual', days?: number | null) =>
    runExclusive(async () => {
      try {
        let result: CollectSummary;
        if (mode === 'manual') {
          result = await collector.importBrowserHistory({ days: days === undefined ? DEFAULT_INITIAL_IMPORT_DAYS : days });
        } else {
          const settings = await historyService.getSettings();
          if (!settings.initialImportCompleted) {
            result = await collector.importBrowserHistory({ days: DEFAULT_INITIAL_IMPORT_DAYS });
          } else if (mode === 'incremental') {
            result = await collector.syncIncremental();
          } else {
            return null;
          }
        }
        clearErrorBadge();
        if (result.added > 0 || result.updated > 0) notifyDataChanged('collector');
        return result;
      } catch (error) {
        showErrorBadge(error);
        throw error;
      }
    });

  chrome.history.onVisited.addListener((item) => {
    liveQueue.push(item);
    // 只采用户真正打开的平台内容页；服务内部自带串行、限速与日额，失败一律吞掉。
    void exposureService.enqueue(item.url ?? '', item.title ?? '').catch(() => undefined);
  });

  void runSync('incremental').catch(() => undefined);
  void attentionTracker.checkpoint().catch(() => undefined);

  const sendUpdateNotification = sendTrackedUpdateNotification;

  chrome.notifications?.onClicked?.addListener((notificationId) => {
    void (async () => {
      try {
        const map = ((await chrome.storage.session.get(NOTIFICATION_URLS_KEY))[NOTIFICATION_URLS_KEY] ?? {}) as Record<string, string>;
        const url = map[notificationId];
        if (url) {
          await chrome.tabs.create({ url });
          delete map[notificationId];
          await chrome.storage.session.set({ [NOTIFICATION_URLS_KEY]: map });
        }
      } catch {
        // Ignore notification cleanup failures.
      }
    })();
  });

  chrome.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === DISCOVERY_ALARM) {
      void trackingService
        .checkDuePages(5, sendUpdateNotification)
        .then((outcomes) => {
          if (outcomes.length > 0) notifyDataChanged('tracking');
          return discoveryService.runScheduledRefresh();
        })
        .catch((error) => console.error('[WebMemory] Discovery/tracking tick failed:', error));
      return;
    }
    if (alarm.name === ATTENTION_ALARM) {
      void attentionTracker.checkpoint().catch(() => undefined);
      return;
    }
    if (alarm.name === SYNC_ALARM) {
      void attentionTracker.checkpoint()
        .catch(() => undefined)
        .then(() => liveQueue.flush())
        .then(() => runSync('incremental'))
        .then(() => insightService.rebuildIfStale())
        .catch((error) => console.error('[WebMemory] Scheduled sync failed:', error));
    }
  });

  chrome.runtime.onInstalled.addListener(() => {
    attentionTracker.setupIdle();
    setupTrackPageContextMenu();
    void chrome.alarms.create(SYNC_ALARM, { periodInMinutes: 1 });
    void chrome.alarms.create(ATTENTION_ALARM, { periodInMinutes: 0.5 });
    void chrome.alarms.create(DISCOVERY_ALARM, { periodInMinutes: 15 });
    void runSync('initial').catch(() => undefined);
  });

  chrome.runtime.onStartup.addListener(() => {
    attentionTracker.setupIdle();
    setupTrackPageContextMenu();
    void chrome.alarms.create(SYNC_ALARM, { periodInMinutes: 1 });
    void chrome.alarms.create(ATTENTION_ALARM, { periodInMinutes: 0.5 });
    void chrome.alarms.create(DISCOVERY_ALARM, { periodInMinutes: 15 });
    void runSync('incremental').catch(() => undefined);
  });

  chrome.contextMenus?.onClicked?.addListener((info, tab) => {
    if (String(info.menuItemId) !== TRACK_PAGE_MENU_ID) return;
    void handleTrackPageMenuClick(info, tab);
  });

  void Promise.resolve(chrome.alarms.create(ATTENTION_ALARM, { periodInMinutes: 0.5 })).catch(() => undefined);
  void Promise.resolve(chrome.alarms.create(DISCOVERY_ALARM, { periodInMinutes: 15 })).catch(() => undefined);

  chrome.runtime.onSuspend.addListener(() => {
    void liveQueue.flush();
    void attentionTracker.checkpoint();
  });

  chrome.action.onClicked.addListener(() => {
    void openManagerPage();
  });

  chrome.runtime.onMessage.addListener((message: unknown, _sender, sendResponse) => {
    if (typeof message !== 'object' || message === null) return false;
    const msg = message as ExtensionMessage;
    if (msg.type === 'WEBMEMORY_OPEN_MANAGER') {
      void openManagerPage(msg.route);
      return false;
    }
    if (msg.type === 'WEBMEMORY_SETTINGS_CHANGED') {
      void attentionTracker.checkpoint().catch(() => undefined);
      return false;
    }
    if (msg.type === 'WEBMEMORY_IMPORT_HISTORY') {
      const payload = (msg.payload ?? {}) as { days?: number | null };
      void liveQueue
        .flush()
        .then(() => runSync('manual', payload.days))
        .then((data) => sendResponse({ ok: true, data }))
        .catch((error) => sendResponse({ ok: false, error: error instanceof Error ? error.message : String(error) }));
      return true;
    }
    if (msg.type === 'WEBMEMORY_HISTORY_STATUS') {
      void historyService.getSettings().then((settings) => {
        sendResponse({ ok: true, data: settings });
      });
      return true;
    }
    return false;
  });
});
