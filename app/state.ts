import { reactive, ref } from 'vue';
import { t } from '../i18n';

export interface ToastAction {
  label: string;
  run: () => void | Promise<void>;
}

export interface ToastItem {
  id: number;
  type: 'success' | 'error' | 'info';
  message: string;
  action?: ToastAction;
}

export const refreshTick = ref(0);
export const toasts = reactive<ToastItem[]>([]);
let toastSequence = 0;

export function refreshData(): void {
  refreshTick.value += 1;
}

export function pushToast(type: ToastItem['type'], message: string, duration = 3600, action?: ToastAction): void {
  const id = ++toastSequence;
  // 带操作按钮的提示至少停留 8 秒，否则用户来不及点「撤销」。
  const lifetime = action ? Math.max(duration, 8000) : duration;
  toasts.push({ id, type, message, action });
  window.setTimeout(() => {
    const index = toasts.findIndex((item) => item.id === id);
    if (index >= 0) toasts.splice(index, 1);
  }, lifetime);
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
