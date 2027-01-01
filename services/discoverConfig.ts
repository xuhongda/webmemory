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
export const LAST_BOOTSTRAP_KEY = 'discoveryLastBootstrapAt';
export const AUTO_REFRESH_INTERVAL_MS = 15 * 60_000;
/** 首次进入发现页自动补充内容的冷却时间：失败后不会每次开页都重打一遍网络。 */
export const BOOTSTRAP_COOLDOWN_MS = 10 * 60_000;

export const DEFAULT_FOLLOWING_INTERVAL_MINUTES = 60;
export const DEFAULT_FEED_INTERVAL_MINUTES = 60;
export const DEFAULT_SOURCE_RETRY_MS = 10 * 60_000;

export interface DefaultDiscoverySource {
  url: string;
  siteUrl: string;
  title: string;
  /** 题材词，用于按用户兴趣画像挑源；第一个词是题材家族。 */
  tags: string[];
}

/**
 * 没有任何订阅源时的候选源池（不是固定清单）：由 selectSeedSources 按用户自己的兴趣画像挑几个。
 * 候选覆盖教育 / 科学 / 技术 / 人文 / 旅行 / 科技等不同题材，且都是实测可访问、体积可控的 RSS。
 */
export const DEFAULT_DISCOVERY_SOURCES: readonly DefaultDiscoverySource[] = [
  { url: 'https://sspai.com/feed', siteUrl: 'https://sspai.com/', title: '少数派', tags: ['技术', '效率', '工具', '数码', '软件', '工作', '方法'] },
  { url: 'https://www.ruanyifeng.com/blog/atom.xml', siteUrl: 'https://www.ruanyifeng.com/blog/', title: '阮一峰的网络日志', tags: ['技术', '编程', '开发', '代码', '计算机', '数学'] },
  { url: 'https://www.ithome.com/rss/', siteUrl: 'https://www.ithome.com/', title: 'IT之家', tags: ['科技', '数码', '手机', '电脑', '芯片', 'AI', '人工智能'] },
  { url: 'https://www.jiemodui.com/rss', siteUrl: 'https://www.jiemodui.com/', title: '芥末堆（教育）', tags: ['教育', '教学', '教师', '课堂', '学生', '备课', '学校', '考试', '教研'] },
  { url: 'https://www.sciencedaily.com/rss/all.xml', siteUrl: 'https://www.sciencedaily.com/', title: 'ScienceDaily', tags: ['科学', '物理', '实验', '研究', '科普', '生物', '化学'] },
  { url: 'https://api.quantamagazine.org/feed/', siteUrl: 'https://www.quantamagazine.org/', title: 'Quanta Magazine', tags: ['科学', '物理', '数学', '量子', '宇宙', '研究'] },
  { url: 'https://aeon.co/feed.rss', siteUrl: 'https://aeon.co/', title: 'Aeon', tags: ['人文', '思想', '哲学', '心理', '文化', '社会'] },
  { url: 'https://www.atlasobscura.com/feeds/latest', siteUrl: 'https://www.atlasobscura.com/', title: 'Atlas Obscura', tags: ['旅行', '地理', '地方', '文化', '历史', '城市'] },
];
