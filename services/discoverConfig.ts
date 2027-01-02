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

/** 高频常看站点的自动订阅/网页关注决策；用户显式删除的域名会长期保留为 dismissed。 */
export const AUTO_SOURCE_DECISIONS_KEY = 'webmemoryAutoSourceDecisionsV1';
export const AUTO_FOLLOW_LAST_RUN_KEY = 'followingAutoFrequentDomainsLastRunV1';
export const AUTO_FOLLOW_WINDOW_MS = 30 * 24 * 60 * 60_000;
export const AUTO_FOLLOW_MIN_VISITS = 8;
export const AUTO_FOLLOW_MIN_DWELL_MS = 3 * 60_000;
export const AUTO_FOLLOW_MAX_DOMAINS = 3;
export const AUTO_FOLLOW_RUN_INTERVAL_MS = 6 * 60 * 60_000;
export const AUTO_FOLLOW_FAILURE_RETRY_MS = 24 * 60 * 60_000;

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
 * 候选覆盖教育 / 科学 / 技术 / 编程 / 科技 / 商业 / 人文 / 设计 / 旅行等题材，
 * 每个都实测过：能返回真实条目、体积可控、无需登录；优先选条目自带配图的源，
 * 聊天流里才不是一片纯文字。
 * tags 的第一个词即题材家族，用来保证「第一次就有多种题材」。
 */
export const DEFAULT_DISCOVERY_SOURCES: readonly DefaultDiscoverySource[] = [
  // —— 中文：教育 / 科学
  { url: 'https://www.jiemodui.com/rss', siteUrl: 'https://www.jiemodui.com/', title: '芥末堆（教育）', tags: ['教育', '教学', '教师', '课堂', '学生', '备课', '学校', '考试', '教研', '政策'] },
  { url: 'https://hechingerreport.org/feed/', siteUrl: 'https://hechingerreport.org/', title: 'The Hechinger Report', tags: ['教育', '学校', '教师', '学生', '教学', '课堂', '政策', '研究'] },
  { url: 'https://www.physixfan.com/feed/', siteUrl: 'https://www.physixfan.com/', title: '物理喵', tags: ['科学', '物理', '数学', '科普', '研究', '学习', '教师'] },
  { url: 'https://phys.org/rss-feed/', siteUrl: 'https://phys.org/', title: 'Phys.org', tags: ['科学', '物理', '量子', '材料', '天文', '实验', '研究'] },
  { url: 'https://www.nature.com/nature.rss', siteUrl: 'https://www.nature.com/', title: 'Nature', tags: ['科学', '研究', '论文', '生物', '物理', '医学'] },
  { url: 'https://api.quantamagazine.org/feed/', siteUrl: 'https://www.quantamagazine.org/', title: 'Quanta Magazine', tags: ['科学', '物理', '数学', '量子', '宇宙', '研究'] },
  // —— 中文：AI / 科技
  { url: 'https://www.qbitai.com/feed', siteUrl: 'https://www.qbitai.com/', title: '量子位', tags: ['AI', '人工智能', '大模型', '机器学习', '机器人', '芯片', '自动驾驶'] },
  { url: 'https://www.leiphone.com/feed', siteUrl: 'https://www.leiphone.com/', title: '雷锋网', tags: ['AI', '人工智能', '智能硬件', '芯片', '机器人', '科技'] },
  { url: 'https://www.ithome.com/rss/', siteUrl: 'https://www.ithome.com/', title: 'IT之家', tags: ['科技', '数码', '手机', '电脑', '芯片', 'AI', '人工智能'] },
  { url: 'https://www.ifanr.com/feed', siteUrl: 'https://www.ifanr.com/', title: '爱范儿', tags: ['科技', '数码', '产品', '手机', '电脑', '评测'] },
  { url: 'https://www.geekpark.net/rss', siteUrl: 'https://www.geekpark.net/', title: '极客公园', tags: ['科技', '互联网', '产品', '创业', '数码'] },
  { url: 'https://www.dgtle.com/rss/dgtle.xml', siteUrl: 'https://www.dgtle.com/', title: '数字尾巴', tags: ['数码', '产品', '手机', '评测', '生活', '摄影'] },
  { url: 'https://www.solidot.org/index.rss', siteUrl: 'https://www.solidot.org/', title: 'Solidot', tags: ['科技', '开源', '硬件', '安全', '科学'] },
  // —— 中文：编程 / 开发
  { url: 'https://www.ruanyifeng.com/blog/atom.xml', siteUrl: 'https://www.ruanyifeng.com/blog/', title: '阮一峰的网络日志', tags: ['编程', '技术', '开发', '代码', '计算机', '数学', '前端'] },
  { url: 'https://www.infoq.cn/feed', siteUrl: 'https://www.infoq.cn/', title: 'InfoQ 中文', tags: ['编程', '开发', '架构', 'Java', '前端', '云', '微服务'] },
  { url: 'https://www.oschina.net/news/rss', siteUrl: 'https://www.oschina.net/', title: '开源中国', tags: ['编程', '开源', '开发', '架构', 'Java', '工具'] },
  { url: 'https://sspai.com/feed', siteUrl: 'https://sspai.com/', title: '少数派', tags: ['技术', '效率', '工具', '数码', '软件', '工作', '方法'] },
  // —— 中文：商业 / 人文
  { url: 'https://www.tmtpost.com/rss.xml', siteUrl: 'https://www.tmtpost.com/', title: '钛媒体', tags: ['商业', '公司', '产业', '科技', '市场', '创业'] },
  { url: 'https://www.gcores.com/rss', siteUrl: 'https://www.gcores.com/', title: '机核', tags: ['人文', '文化', '游戏', '历史', '故事', '社会'] },
  { url: 'https://aeon.co/feed.rss', siteUrl: 'https://aeon.co/', title: 'Aeon', tags: ['人文', '思想', '哲学', '心理', '文化', '社会'] },
  { url: 'https://www.atlasobscura.com/feeds/latest', siteUrl: 'https://www.atlasobscura.com/', title: 'Atlas Obscura', tags: ['旅行', '地理', '地方', '文化', '历史', '城市'] },
  // —— 英文：技术 / 设计 / 科技
  { url: 'https://www.smashingmagazine.com/feed/', siteUrl: 'https://www.smashingmagazine.com/', title: 'Smashing Magazine', tags: ['设计', '前端', '网页', 'UI', '开发', 'CSS'] },
  { url: 'https://feeds.arstechnica.com/arstechnica/index', siteUrl: 'https://arstechnica.com/', title: 'Ars Technica', tags: ['科技', '硬件', '安全', '软件', '科学'] },
  { url: 'https://www.technologyreview.com/feed/', siteUrl: 'https://www.technologyreview.com/', title: 'MIT Technology Review', tags: ['科技', 'AI', '技术', '研究', '产业', '生物'] },
  { url: 'https://www.theverge.com/rss/index.xml', siteUrl: 'https://www.theverge.com/', title: 'The Verge', tags: ['科技', '数码', '产品', '公司', 'AI'] },
];
