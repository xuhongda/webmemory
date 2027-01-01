import { describe, expect, it, afterEach, vi } from 'vitest';
import { en } from '../i18n/en';
import { zhCN } from '../i18n/zh-CN';
import { locale, normalizeLocale, resolveBrowserLocale, t } from '../i18n';

describe('i18n dictionaries and automatic browser locale selection', () => {
  const original = locale.value;

  afterEach(() => {
    locale.value = original;
    vi.unstubAllGlobals();
  });

  it('has identical key sets in English and Chinese dictionaries', () => {
    expect(Object.keys(zhCN).sort()).toEqual(Object.keys(en).sort());
  });

  it('translates navigation and button labels in both languages', () => {
    locale.value = 'zh-CN';
    expect(t('nav.dashboard')).toBe('我的记忆');
    expect(t('nav.settings')).toBe('设置');
    locale.value = 'en';
    expect(t('nav.dashboard')).toBe('My Memory');
    expect(t('nav.settings')).toBe('Settings');
  });

  it('interpolates named parameters', () => {
    locale.value = 'en';
    expect(t('common.daysAgo', { n: 3 })).toBe('3 days ago');
    expect(t('hist.deleteBatchDesc', { n: 5 })).toContain('5');
  });

  it('normalizes browser locales to zh-CN for Chinese and en for all other languages', () => {
    expect(normalizeLocale('zh-CN')).toBe('zh-CN');
    expect(normalizeLocale('zh-TW')).toBe('zh-CN');
    expect(normalizeLocale('en-US')).toBe('en');
    expect(normalizeLocale('fr-FR')).toBe('en');
    expect(normalizeLocale('')).toBeNull();
    expect(normalizeLocale(null)).toBeNull();
  });

  it('resolves browser UI language automatically via chrome.i18n or navigator.language', () => {
    vi.stubGlobal('chrome', { i18n: { getUILanguage: () => 'zh-CN' } });
    expect(resolveBrowserLocale()).toBe('zh-CN');

    vi.stubGlobal('chrome', { i18n: { getUILanguage: () => 'ja-JP' } });
    expect(resolveBrowserLocale()).toBe('en');

    vi.stubGlobal('chrome', undefined);
    vi.stubGlobal('navigator', { language: 'zh-HK' });
    expect(resolveBrowserLocale()).toBe('zh-CN');

    vi.stubGlobal('navigator', { language: 'de-DE' });
    expect(resolveBrowserLocale()).toBe('en');
  });
});
