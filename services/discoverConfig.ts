export const DISCOVERY_ENABLED_KEY = 'discoveryEnabled';
export const AUTO_DISCOVERY_ENABLED_KEY = 'discoveryAutoRefreshEnabled';
export const UPDATE_NOTIFICATIONS_KEY = 'updateNotificationsEnabled';
export const DISCOVER_VIEW_MODE_KEY = 'discoverViewMode'; // default 'list' for 10-second scanning
export const DISCOVER_SEARCH_ENGINE_KEY = 'discoverySearchEngine';
export const DISCOVER_SEARCH_ENGINE_REGION_MIGRATED_KEY = 'discoverySearchEngineRegionMigratedV1';
export const FOLLOWING_INTERVAL_KEY = 'followingDefaultInterval';
export const DISCOVERY_BLOCKED_TOPICS_KEY = 'discoveryBlockedTopicKeys';
export const DISCOVERY_CUSTOM_INTERESTS_KEY = 'discoveryCustomInterests';
export const LAST_AUTO_REFRESH_KEY = 'discoveryLastAutoRefreshAt';
export const TRIED_DOMAINS_KEY = 'discoveryTriedDomains';
export const AUTO_REFRESH_INTERVAL_MS = 15 * 60_000;

export const DEFAULT_FOLLOWING_INTERVAL_MINUTES = 60;
export const DEFAULT_FEED_INTERVAL_MINUTES = 60;
export const DEFAULT_SOURCE_RETRY_MS = 10 * 60_000;

export interface DefaultDiscoverySource {
  url: string;
  siteUrl: string;
  title: string;
}

/** 没有任何订阅源时补充的热门公开源，保证首次开启也能看到内容。 */
export const DEFAULT_DISCOVERY_SOURCES: readonly DefaultDiscoverySource[] = [
  { url: 'https://news.ycombinator.com/rss', siteUrl: 'https://news.ycombinator.com/', title: 'Hacker News' },
  { url: 'https://sspai.com/feed', siteUrl: 'https://sspai.com/', title: '少数派' },
  { url: 'https://www.ruanyifeng.com/blog/atom.xml', siteUrl: 'https://www.ruanyifeng.com/blog/', title: '阮一峰的网络日志' },
  { url: 'https://www.solidot.org/index.rss', siteUrl: 'https://www.solidot.org/', title: 'Solidot' },
  { url: 'https://www.oschina.net/news/rss', siteUrl: 'https://www.oschina.net/', title: '开源中国' },
];
