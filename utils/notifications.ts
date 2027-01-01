import type { PageUpdateRecord, TrackedPageRecord } from '../types';
import { t } from '../i18n';

const NOTIFICATION_URLS_KEY = 'webmemoryNotificationUrls';

function notificationLabel(isImportant: boolean): string {
  if (typeof window !== 'undefined') {
    return isImportant ? t('updateModal.important') : t('updateModal.normal');
  }
  const messageName = isImportant ? 'notificationImportant' : 'notificationPageUpdate';
  const nativeLabel = typeof chrome !== 'undefined' && chrome.i18n?.getMessage ? chrome.i18n.getMessage(messageName) : '';
  return nativeLabel || (isImportant ? t('updateModal.important') : t('follow.normalUpdate'));
}

export async function sendTrackedUpdateNotification(page: TrackedPageRecord, update: PageUpdateRecord): Promise<void> {
  if (typeof chrome === 'undefined' || typeof chrome.notifications?.create !== 'function') return;
  const id = `wm_track_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const isImportant = update.important !== false;
  try {
    if (chrome.storage?.session) {
      const existing = (await chrome.storage.session.get(NOTIFICATION_URLS_KEY))[NOTIFICATION_URLS_KEY] ?? {};
      const map = { ...(existing as Record<string, string>), [id]: update.url };
      await chrome.storage.session.set({ [NOTIFICATION_URLS_KEY]: map });
    }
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
