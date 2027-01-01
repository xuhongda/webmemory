import type { QuickTrackResult } from '../types';
import { trackingService, type TrackingService, type TrackChangeNotifier } from './trackingService';
import { requestCrawlPermissions } from './permissionService';
import {
  sendTrackStatusNotification,
  sendTrackedUpdateNotification,
  type TrackStatusNotificationKind,
} from '../utils/notifications';
import { notifyDataChanged } from '../utils/events';
import { assertSafePublicHttpUrl } from '../utils/urlSafety';
import { t } from '../i18n';

export const TRACK_PAGE_MENU_ID = 'webmemory-track-page';

export interface TrackPageMenuInfo {
  menuItemId: string | number;
  pageUrl?: string;
  frameUrl?: string;
}

export interface TrackPageMenuTab {
  url?: string;
  title?: string;
}

export interface TrackPageMenuDeps {
  tracking?: TrackingService;
  requestPermission?: () => Promise<boolean>;
  notifyStatus?: typeof sendTrackStatusNotification;
  notifyChanged?: (source?: string) => void;
  sendUpdateNotification?: TrackChangeNotifier;
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export function setupTrackPageContextMenu(): void {
  if (typeof chrome === 'undefined' || !chrome.contextMenus?.create) return;
  const native = typeof chrome.i18n?.getMessage === 'function' ? chrome.i18n.getMessage('contextMenuTrackPage') : '';
  const title = native || t('track.menuLabel');

  const create = () => {
    try {
      chrome.contextMenus.create(
        {
          id: TRACK_PAGE_MENU_ID,
          title,
          contexts: ['page', 'frame', 'selection', 'link', 'image', 'video', 'audio'],
          documentUrlPatterns: ['http://*/*', 'https://*/*'],
        },
        () => {
          // Consume lastError (e.g. duplicate id) so Chrome does not log unchecked errors.
          void chrome.runtime?.lastError;
        },
      );
    } catch (error) {
      console.warn('[WebMemory] Failed to create context menu:', error);
    }
  };

  let started = false;
  const start = () => {
    if (started) return;
    started = true;
    create();
  };

  if (typeof chrome.contextMenus.removeAll === 'function') {
    try {
      const result = chrome.contextMenus.removeAll(start) as unknown;
      if (result && typeof (result as Promise<void>).then === 'function') {
        (result as Promise<void>).then(start, start);
      }
    } catch {
      start();
    }
  } else {
    start();
  }
}

async function safeNotifyStatus(
  notifier: typeof sendTrackStatusNotification,
  kind: TrackStatusNotificationKind,
  title: string,
  options?: { permissionRequired?: boolean; error?: string },
): Promise<void> {
  try {
    await notifier(kind, title, options);
  } catch {
    // Status feedback must never fail the tracking operation.
  }
}

export async function handleTrackPageMenuClick(
  info: TrackPageMenuInfo,
  tab?: TrackPageMenuTab,
  deps: TrackPageMenuDeps = {},
): Promise<void> {
  if (!info || String(info.menuItemId) !== TRACK_PAGE_MENU_ID) return;
  const rawUrl = (tab?.url || info.pageUrl || info.frameUrl || '').trim();
  const rawTitle = (tab?.title || '').replace(/\s+/g, ' ').trim();
  const tracking = deps.tracking ?? trackingService;
  const notifyStatus = deps.notifyStatus ?? sendTrackStatusNotification;
  const notifyChanged = deps.notifyChanged ?? notifyDataChanged;
  const sendUpdateNotification = deps.sendUpdateNotification ?? sendTrackedUpdateNotification;

  try {
    assertSafePublicHttpUrl(rawUrl);
  } catch (err) {
    await safeNotifyStatus(notifyStatus, 'failed', rawTitle || rawUrl, { error: errorMessage(err) });
    return;
  }

  // Start the permission request synchronously while the click gesture is still active,
  // then persist the lightweight record without waiting for permission or network.
  let permissionSettled: Promise<boolean>;
  try {
    const requestPermission = deps.requestPermission ?? requestCrawlPermissions;
    permissionSettled = Promise.resolve(requestPermission()).catch(() => false);
  } catch {
    permissionSettled = Promise.resolve(false);
  }

  let result: QuickTrackResult;
  try {
    result = await tracking.trackPageQuickly({ url: rawUrl, title: rawTitle });
  } catch (err) {
    await safeNotifyStatus(notifyStatus, 'failed', rawTitle || rawUrl, { error: errorMessage(err) });
    return;
  }

  try {
    notifyChanged('context-menu-track');
  } catch {
    // Ignore UI broadcast failures.
  }

  const granted = await permissionSettled;
  const displayTitle = result.page.title || rawTitle || result.page.url;

  if (result.alreadyTracked) {
    await safeNotifyStatus(notifyStatus, 'already', displayTitle, { permissionRequired: !granted });
    return;
  }

  if (!granted) {
    if (result.page.id !== undefined) {
      try {
        await tracking.markPermissionRequired(result.page.id);
      } catch {
        // Keeping the tracked record is more important than the permission hint.
      }
    }
    try {
      notifyChanged('context-menu-track');
    } catch {
      // Ignore UI broadcast failures.
    }
    await safeNotifyStatus(notifyStatus, result.resumed ? 'resumed' : 'started', displayTitle, { permissionRequired: true });
    return;
  }

  await safeNotifyStatus(notifyStatus, result.resumed ? 'resumed' : 'started', displayTitle);

  const pageId = result.page.id;
  if (pageId === undefined) return;
  void tracking
    .checkTrackedPage(pageId, sendUpdateNotification)
    .then(() => {
      try {
        notifyChanged('tracking-check');
      } catch {
        // Ignore UI broadcast failures.
      }
    })
    .catch((err) => console.error('[WebMemory] Initial tracked page check failed:', err));
}
