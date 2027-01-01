import { reactive, ref } from 'vue';
import { t } from '../i18n';

export interface ToastItem {
  id: number;
  type: 'success' | 'error' | 'info';
  message: string;
}

export const refreshTick = ref(0);
export const toasts = reactive<ToastItem[]>([]);
let toastSequence = 0;

export function refreshData(): void {
  refreshTick.value += 1;
}

export function pushToast(type: ToastItem['type'], message: string, duration = 3600): void {
  const id = ++toastSequence;
  toasts.push({ id, type, message });
  window.setTimeout(() => {
    const index = toasts.findIndex((item) => item.id === id);
    if (index >= 0) toasts.splice(index, 1);
  }, duration);
}

export function removeToast(id: number): void {
  const index = toasts.findIndex((item) => item.id === id);
  if (index >= 0) toasts.splice(index, 1);
}

export function openOriginalUrl(url: string): void {
  if (!/^https?:\/\//i.test(url)) {
    pushToast('error', t('common.httpOnly'));
    return;
  }
  if (typeof chrome !== 'undefined' && chrome.tabs?.create) {
    void chrome.tabs.create({ url });
  } else {
    window.open(url, '_blank', 'noopener,noreferrer');
  }
}
