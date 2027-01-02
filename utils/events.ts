export const DATA_CHANGED_EVENT = 'webmemory:data-changed';
export const GLOBAL_SEARCH_EVENT = 'webmemory:global-search';
export const OPEN_MOBILE_MENU_EVENT = 'webmemory:open-mobile-menu';
const CHANNEL_NAME = 'webmemory-data-channel';

export interface DataChangeDetail {
  source: string;
  at: number;
}

function createChannel(): BroadcastChannel | null {
  if (typeof BroadcastChannel === 'undefined') return null;
  return new BroadcastChannel(CHANNEL_NAME);
}

let publisherChannel: BroadcastChannel | null = null;

export function notifyDataChanged(source = 'app'): void {
  const detail = { source, at: Date.now() } satisfies DataChangeDetail;
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent<DataChangeDetail>(DATA_CHANGED_EVENT, { detail }));
  }
  if (!publisherChannel) publisherChannel = createChannel();
  publisherChannel?.postMessage(detail);
}

export function onDataChanged(listener: () => void): () => void {
  const localHandler = () => listener();
  window.addEventListener(DATA_CHANGED_EVENT, localHandler);
  const channel = createChannel();
  if (channel) {
    channel.onmessage = () => listener();
  }
  return () => {
    window.removeEventListener(DATA_CHANGED_EVENT, localHandler);
    channel?.close();
  };
}
