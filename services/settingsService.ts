import type { AppSettings } from '../types';
import { SettingsRepository } from '../database/settingsRepository';
import { notifyDataChanged } from '../utils/events';
import { normalizeDomainRule } from '../utils/url';

export class SettingsService {
  constructor(private readonly repository = new SettingsRepository()) {}

  getSettings(): Promise<AppSettings> {
    return this.repository.getAppSettings();
  }

  async updateSettings(patch: Partial<AppSettings>): Promise<AppSettings> {
    const settings = await this.repository.updateAppSettings(patch);
    notifyDataChanged('settings');
    if (typeof chrome !== 'undefined' && chrome.runtime?.sendMessage) {
      void chrome.runtime.sendMessage({ type: 'WEBMEMORY_SETTINGS_CHANGED' }).catch(() => undefined);
    }
    return settings;
  }

  async toggleRecording(enabled: boolean): Promise<AppSettings> {
    return this.updateSettings({ recordingEnabled: enabled });
  }

  async setAttentionTracking(enabled: boolean): Promise<AppSettings> {
    return this.updateSettings({ attentionTrackingEnabled: enabled });
  }

  async addExcludedDomain(domain: string): Promise<AppSettings> {
    const clean = normalizeDomainRule(domain);
    if (!clean || !/^[a-z0-9.*:-]+$/.test(clean) || clean.includes('..')) {
      throw new Error('请输入有效的域名，例如 example.com。');
    }
    const current = await this.getSettings();
    if (current.excludedDomains.includes(clean)) return current;
    return this.updateSettings({ excludedDomains: [...current.excludedDomains, clean] });
  }

  async removeExcludedDomain(domain: string): Promise<AppSettings> {
    const current = await this.getSettings();
    return this.updateSettings({ excludedDomains: current.excludedDomains.filter((item) => item !== domain) });
  }

  getValue<T>(key: string, fallback: T): Promise<T> {
    return this.repository.getValue(key, fallback);
  }

  setValue<T>(key: string, value: T): Promise<void> {
    return this.repository.setValue(key, value);
  }
}

export const settingsService = new SettingsService();
