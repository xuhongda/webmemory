import type { AppSettings } from '../types';
import { getDomainFromUrl, isDomainExcluded, isSupportedWebUrl } from '../utils/url';

const SESSION_STORAGE_KEY = 'webmemoryAttentionSession';
const IDLE_THRESHOLD_SECONDS = 60;
const MAX_CREDIT_INTERVAL_MS = 45_000;

export interface ActiveAttentionSegment {
  url: string;
  startedAt: number;
  lastCheckpointAt: number;
}

export interface AttentionTrackerDeps {
  getSettings: () => Promise<AppSettings>;
  addDwellTime: (url: string, deltaMs: number) => Promise<boolean>;
  storageArea?: chrome.storage.StorageArea | null;
}

async function readPersistedSegment(storageArea?: chrome.storage.StorageArea | null): Promise<ActiveAttentionSegment | null> {
  if (!storageArea) return null;
  try {
    const items = await storageArea.get(SESSION_STORAGE_KEY);
    const value = items[SESSION_STORAGE_KEY] as ActiveAttentionSegment | undefined;
    return value && typeof value.url === 'string' && typeof value.lastCheckpointAt === 'number' ? value : null;
  } catch {
    return null;
  }
}

async function writePersistedSegment(segment: ActiveAttentionSegment | null, storageArea?: chrome.storage.StorageArea | null): Promise<void> {
  if (!storageArea) return;
  try {
    if (segment) await storageArea.set({ [SESSION_STORAGE_KEY]: segment });
    else await storageArea.remove(SESSION_STORAGE_KEY);
  } catch {
    // storage.session can be unavailable in non-extension unit tests.
  }
}

export function createAttentionTracker(deps: AttentionTrackerDeps) {
  let fallbackSegment: ActiveAttentionSegment | null = null;
  let chain: Promise<unknown> = Promise.resolve();

  const enqueue = (task: () => Promise<void>): Promise<void> => {
    const next = chain.then(task, task);
    chain = next.catch(() => undefined);
    return next;
  };

  const resolveCandidateUrl = async (): Promise<string | null> => {
    if (typeof chrome === 'undefined' || !chrome.tabs || !chrome.windows) return null;
    const settings = await deps.getSettings();
    if (!settings.recordingEnabled || !settings.attentionTrackingEnabled) return null;

    if (chrome.idle?.queryState) {
      try {
        const state = await chrome.idle.queryState(IDLE_THRESHOLD_SECONDS);
        if (state !== 'active') return null;
      } catch {
        // Ignore idle query failure and fall back to window focus only.
      }
    }

    let focusedWindow: chrome.windows.Window | undefined;
    try {
      focusedWindow = await chrome.windows.getLastFocused({ windowTypes: ['normal'] });
    } catch {
      return null;
    }
    if (!focusedWindow?.focused || focusedWindow.id === undefined) return null;

    const tabs = await chrome.tabs.query({ active: true, windowId: focusedWindow.id });
    const activeUrl = tabs[0]?.url;
    if (!activeUrl || !isSupportedWebUrl(activeUrl)) return null;
    if (isDomainExcluded(getDomainFromUrl(activeUrl), settings.excludedDomains)) return null;
    return activeUrl;
  };

  const checkpoint = (): Promise<void> =>
    enqueue(async () => {
      const now = Date.now();
      const persisted = await readPersistedSegment(deps.storageArea);
      const previous = persisted ?? fallbackSegment;
      if (previous) {
        const delta = Math.min(now - previous.lastCheckpointAt, MAX_CREDIT_INTERVAL_MS);
        if (delta >= 2000) {
          await deps.addDwellTime(previous.url, delta);
        }
      }
      const nextUrl = await resolveCandidateUrl();
      const next: ActiveAttentionSegment | null = nextUrl ? { url: nextUrl, startedAt: now, lastCheckpointAt: now } : null;
      fallbackSegment = next;
      await writePersistedSegment(next, deps.storageArea);
    });

  const setupIdle = () => {
    try {
      chrome.idle?.setDetectionInterval?.(IDLE_THRESHOLD_SECONDS);
    } catch {
      // Ignore environments without chrome.idle.
    }
  };

  const registerListeners = () => {
    setupIdle();
    chrome.tabs.onActivated.addListener(() => void checkpoint().catch(() => undefined));
    chrome.tabs.onUpdated.addListener((_tabId, changeInfo, tab) => {
      if (changeInfo.url && tab.active) void checkpoint().catch(() => undefined);
    });
    chrome.windows.onFocusChanged.addListener(() => void checkpoint().catch(() => undefined));
    chrome.idle?.onStateChanged?.addListener(() => void checkpoint().catch(() => undefined));
  };

  return { checkpoint, registerListeners, setupIdle };
}
