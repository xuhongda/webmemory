import type { PageUpdateRecord, TrackedPageRecord } from '../types';
import { t } from '../i18n';

export const NOTIFICATION_URLS_KEY = 'webmemoryNotificationUrls';
export type TrackStatusNotificationKind = 'started' | 'resumed' | 'already' | 'failed';

function nativeOr(key: string, fallback: string): string {
  const native = typeof chrome !== 'undefined' && chrome.i18n?.getMessage ? chrome.i18n.getMessage(key) : '';
  return native || fallback;
}

function notificationLabel(isImportant: boolean): string {
  if (typeof window !== 'undefined') {
    return isImportant ? t('updateModal.important') : t('updateModal.normal');
  }
  const messageName = isImportant ? 'notificationImportant' : 'notificationPageUpdate';
  return nativeOr(messageName, isImportant ? t('updateModal.important') : t('follow.normalUpdate'));
}

async function storeNotificationTarget(id: string, targetUrl: string): Promise<void> {
  if (!chrome.storage?.session || !targetUrl) return;
  const existing = (await chrome.storage.session.get(NOTIFICATION_URLS_KEY))[NOTIFICATION_URLS_KEY] ?? {};
  const map = { ...(existing as Record<string, string>), [id]: targetUrl };
  await chrome.storage.session.set({ [NOTIFICATION_URLS_KEY]: map });
}

export async function sendTrackedUpdateNotification(page: TrackedPageRecord, update: PageUpdateRecord): Promise<void> {
  if (typeof chrome === 'undefined' || typeof chrome.notifications?.create !== 'function') return;
  const id = `wm_track_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const isImportant = update.important !== false;
  try {
    await storeNotificationTarget(id, update.url);
    await chrome.notifications.create(id, {
      type: 'basic',
      iconUrl: chrome.runtime.getURL('icon-128.png'),
      title: `${notificationLabel(isImportant)}：${(page.title || page.domain).slice(0, 32)}`,
      message: update.summary.slice(0, 160),
      priority: 1,
      isClickable: true,
    });
  } catch {
    // Ignore notification platform errors.
  }
}

export async function sendTrackStatusNotification(
  kind: TrackStatusNotificationKind,
  title: string,
  options: { permissionRequired?: boolean; error?: string } = {},
): Promise<void> {
  if (typeof chrome === 'undefined' || typeof chrome.notifications?.create !== 'function') return;
  const id = `wm_track_status_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

  let label = '';
  let body = '';
  switch (kind) {
    case 'started':
      label = nativeOr('notificationTrackStarted', t('track.notifyStartedTitle'));
      body = options.permissionRequired
        ? nativeOr('notificationTrackPermissionBody', t('track.notifyPermissionBody'))
        : nativeOr('notificationTrackStartedBody', t('track.notifyStartedBody'));
      break;
    case 'resumed':
      label = nativeOr('notificationTrackResumed', t('track.notifyResumedTitle'));
      body = options.permissionRequired
        ? nativeOr('notificationTrackPermissionBody', t('track.notifyPermissionBody'))
        : nativeOr('notificationTrackResumedBody', t('track.notifyResumedBody'));
      break;
    case 'already':
      label = nativeOr('notificationTrackAlready', t('track.notifyAlreadyTitle'));
      body = options.permissionRequired
        ? nativeOr('notificationTrackPermissionBody', t('track.notifyPermissionBody'))
        : nativeOr('notificationTrackAlreadyBody', t('track.notifyAlreadyBody'));
      break;
    case 'failed':
      label = nativeOr('notificationTrackFailed', t('track.notifyFailedTitle'));
      body = nativeOr('notificationTrackFailedBody', t('track.notifyFailedBody'));
      if (options.error) body = `${body} ${options.error}`;
      break;
  }

  try {
    const managerUrl = chrome.runtime?.getURL ? `${chrome.runtime.getURL('manager.html')}#/discover?tab=following` : '';
    await storeNotificationTarget(id, managerUrl);
    await chrome.notifications.create(id, {
      type: 'basic',
      iconUrl: chrome.runtime.getURL('icon-128.png'),
      title: `${label}：${(title || '').slice(0, 40)}`,
      message: body.slice(0, 180),
      priority: 1,
      isClickable: true,
    });
  } catch {
    // Ignore notification platform errors.
  }
}
