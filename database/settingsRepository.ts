import { DEFAULT_SETTINGS, type AppSettings, type SettingRecord } from '../types';
import { database, type WebMemoryDatabase } from './db';

const APP_SETTING_KEYS: Array<keyof AppSettings> = [
  'recordingEnabled',
  'attentionTrackingEnabled',
  'excludedDomains',
  'initialImportCompleted',
  'lastSyncTime',
];

export class SettingsRepository {
  constructor(private readonly db: WebMemoryDatabase = database) {}

  async getValue<T>(key: string, fallback: T): Promise<T> {
    const row = await this.db.settings.where('key').equals(key).first();
    return row ? (row.value as T) : fallback;
  }

  async setValue<T>(key: string, value: T): Promise<void> {
    await this.db.transaction('rw', this.db.settings, async () => {
      const existing = await this.db.settings.where('key').equals(key).first();
      const row: SettingRecord<T> = existing ? { ...existing, value } : { key, value };
      await this.db.settings.put(row as SettingRecord);
    });
  }

  async getAppSettings(): Promise<AppSettings> {
    const rows = await this.db.settings.where('key').anyOf(APP_SETTING_KEYS).toArray();
    const map = new Map(rows.map((row) => [row.key, row.value]));
    return {
      recordingEnabled: (map.get('recordingEnabled') as boolean | undefined) ?? DEFAULT_SETTINGS.recordingEnabled,
      attentionTrackingEnabled:
        (map.get('attentionTrackingEnabled') as boolean | undefined) ?? DEFAULT_SETTINGS.attentionTrackingEnabled,
      excludedDomains: Array.isArray(map.get('excludedDomains'))
        ? (map.get('excludedDomains') as string[])
        : [...DEFAULT_SETTINGS.excludedDomains],
      initialImportCompleted:
        (map.get('initialImportCompleted') as boolean | undefined) ?? DEFAULT_SETTINGS.initialImportCompleted,
      lastSyncTime: (map.get('lastSyncTime') as number | undefined) ?? DEFAULT_SETTINGS.lastSyncTime,
    };
  }

  async updateAppSettings(patch: Partial<AppSettings>): Promise<AppSettings> {
    const current = await this.getAppSettings();
    const next: AppSettings = {
      recordingEnabled: patch.recordingEnabled ?? current.recordingEnabled,
      attentionTrackingEnabled: patch.attentionTrackingEnabled ?? current.attentionTrackingEnabled,
      excludedDomains: Array.from(
        new Set((patch.excludedDomains ?? current.excludedDomains).map((item) => item.trim().toLowerCase()).filter(Boolean)),
      ),
      initialImportCompleted: patch.initialImportCompleted ?? current.initialImportCompleted,
      lastSyncTime: patch.lastSyncTime ?? current.lastSyncTime,
    };
    await this.db.transaction('rw', this.db.settings, async () => {
      for (const key of APP_SETTING_KEYS) {
        const existing = await this.db.settings.where('key').equals(key).first();
        await this.db.settings.put(existing ? { ...existing, value: next[key] } : { key, value: next[key] });
      }
    });
    return next;
  }
}
