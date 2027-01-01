import { computed, ref } from 'vue';
import { en, type MessageKey } from './en';
import { zhCN } from './zh-CN';

export type Locale = 'zh-CN' | 'en';
export type { MessageKey } from './en';

const dictionaries: Record<Locale, Record<MessageKey, string>> = {
  'zh-CN': zhCN,
  en,
};

export function normalizeLocale(raw: string | null | undefined): Locale | null {
  if (!raw) return null;
  return raw.toLowerCase().startsWith('zh') ? 'zh-CN' : 'en';
}

export function resolveBrowserLocale(): Locale {
  const uiLanguage = typeof chrome !== 'undefined' && chrome.i18n?.getUILanguage ? chrome.i18n.getUILanguage() : '';
  return normalizeLocale(uiLanguage) ?? normalizeLocale(typeof navigator !== 'undefined' ? navigator.language : '') ?? 'en';
}

export const locale = ref<Locale>(resolveBrowserLocale());
export const intlLocale = computed(() => (locale.value === 'zh-CN' ? 'zh-CN' : 'en-US'));

if (typeof document !== 'undefined') document.documentElement.lang = locale.value;

export function t(key: MessageKey, params?: Record<string, string | number>): string {
  const template = dictionaries[locale.value]?.[key] ?? en[key] ?? key;
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (_, name: string) => (name in params ? String(params[name]) : `{${name}}`));
}
