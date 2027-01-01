import type { TrackedPageRecord } from '../types';
import { requestCrawlPermissions } from '../services/permissionService';
import { trackingService } from '../services/trackingService';
import { pushToast } from '../app/state';
import { t } from '../i18n';

export function formatInterval(minutes: number): string {
  if (minutes < 60) return t('interval.minutes', { n: minutes });
  if (minutes >= 1440 && minutes % 1440 === 0) {
    return t('interval.days', { n: minutes / 1440 });
  }
  if (minutes % 60 === 0) return t('interval.hours', { n: minutes / 60 });
  return t('interval.hours', { n: (minutes / 60).toFixed(1) });
}

export async function trackPageInteractively(rawUrl: string, intervalMinutes = 60): Promise<TrackedPageRecord | null> {
  // Call request() first: Chrome skips the prompt when permission is already granted.
  const granted = await requestCrawlPermissions();
  if (!granted) {
    pushToast('error', t('track.permDenied'));
    return null;
  }
  try {
    const page = await trackingService.addTrackedPage(rawUrl, intervalMinutes);
    if (page.lastStatus === 'error') {
      pushToast('info', t('track.firstError', { err: page.lastError ?? '' }), 6000);
    } else {
      pushToast('success', t('track.started', { title: page.title.slice(0, 28), interval: formatInterval(page.intervalMinutes) }));
    }
    return page;
  } catch (err) {
    pushToast('error', t('track.addFailed', { msg: err instanceof Error ? err.message : String(err) }), 6000);
    return null;
  }
}
