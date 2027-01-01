import { locale, t } from '../i18n';

export function formatBytes(bytes: number | null): string {
  if (bytes === null || !Number.isFinite(bytes) || bytes <= 0) return '—';
  const units = ['B', 'KB', 'MB', 'GB'];
  let value = bytes;
  let unitIndex = 0;
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }
  return `${value >= 10 || unitIndex === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[unitIndex]}`;
}

export function formatNumber(value: number): string {
  return new Intl.NumberFormat(locale.value).format(value);
}

export function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return t('duration.unrecorded');
  if (ms < 60_000) return t('duration.seconds', { n: Math.max(1, Math.round(ms / 1000)) });
  if (ms < 3_600_000) return t('duration.minutes', { n: Math.max(1, Math.round(ms / 60_000)) });
  return t('duration.hours', { n: (ms / 3_600_000).toFixed(1) });
}
