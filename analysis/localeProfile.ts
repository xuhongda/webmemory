/**
 * 语言/区域画像（locale profile）：把「跟语言绑死」的东西从排序核心里摘出来。
 *
 * 为什么要这一层：算法本身是普适的（配额、去重、置信度配比都只看相对量），
 * 但分词规则、停用词、家族词典、相关性门槛的标定是**语料相关**的。
 * 上一版把这些写死在中文里，海外用户装上去会出现「池子还在、全被门槛滤空」这种灾难性失败。
 *
 * 现在只保留两种实现（zh-CN / en），结构上允许继续加 ja / de / es：
 * 新增语言 = 新增一份 LOCALE_PROFILES 条目，不改任何排序代码。
 */
export type LocaleId = 'zh-CN' | 'en';

export interface LocaleProfile {
  id: LocaleId;
  /** 给 Intl.Segmenter 用的语言标签。 */
  segmenterLocale: string;
  /** 停用词：分词后直接丢弃。 */
  stopwords: ReadonlySet<string>;
  /** 是否启用 CJK 规则（二元组召回、2–8 字词形校验）。 */
  cjk: boolean;
  /**
   * 相关性门槛的缩放系数：1 = 中文基线。
   *
   * 实测结论（tests/gateCalibration.test.ts）：这个系数在 0.3–1.0 之间对「进池条数」零影响，
   * 因为真正的关卡是总分下限（minScoreSearch / minScoreDefault，量级 10–20），
   * 而 relevance 门槛（0.06–0.14）只在高分候选里做兜底剔除。
   * 所以它不是调参杠杆，两种语言都保持 1；哪天供给形态变了（例如整页只给正文摘要），
   * 先重跑那个扫描，再决定动不动它。
   */
  relevanceGateScale: number;
}

/**
 * 中文停用词：与原实现逐字一致（含英文通用词与中文平台名），
 * 保证这一层抽象不改变任何既有行为。
 */
const ZH_STOPWORDS = new Set([
  '的', '了', '是', '在', '和', '与', '或', '及', '对', '为', '以', '从', '到', '被', '把', '让', '向', '用', '有', '无', '不', '也', '都', '就', '还', '很', '更', '最', '一个', '一种', '如何', '怎么', '什么', '为什么', '哪些', '哪个', '可以', '进行', '通过', '使用', '方法', '教程', '指南', '详解', '介绍', '总结', '分析', '实现', '问题', '方案', '相关', '推荐', '最新', '免费', '在线', '官方', '网站', '首页', '官网', '文档', '专栏', '文章', '博客', '帖子', '讨论', '知乎', '百度', '谷歌', '必应', '搜索', '百度搜索', 'google', 'bing', 'baidu', 'duckduckgo', 'sogou', '搜索结果',
  'the', 'a', 'an', 'of', 'in', 'on', 'for', 'to', 'and', 'or', 'with', 'by', 'from', 'at', 'is', 'are', 'was', 'were', 'be', 'been', 'how', 'what', 'why', 'which', 'can', 'you', 'your', 'we', 'i', 'my', 'our', 'it', 'this', 'that', 'these', 'those', 'as', 'using', 'use', 'guide', 'tutorial', 'official', 'docs', 'documentation', 'home', 'index', 'html', 'php', 'aspx', 'htm', 'www', 'com', 'org', 'net', 'cn', 'io', 'dev', 'co', 'www2', 'm',
]);

/** 英文停用词：在通用词之外补上新闻/博客标题里高频但无区分度的词。 */
const EN_STOPWORDS = new Set([
  'the', 'a', 'an', 'of', 'in', 'on', 'for', 'to', 'and', 'or', 'with', 'by', 'from', 'at', 'is', 'are', 'was', 'were', 'be', 'been', 'being',
  'how', 'what', 'why', 'which', 'who', 'when', 'where', 'can', 'could', 'should', 'would', 'will', 'just', 'you', 'your', 'we', 'our', 'i', 'my', 'it', 'its', 'this', 'that', 'these', 'those',
  'as', 'than', 'then', 'so', 'not', 'no', 'yes', 'all', 'any', 'more', 'most', 'much', 'many', 'some', 'about', 'after', 'before', 'into', 'over', 'under', 'up', 'down', 'out', 'new', 'now',
  'using', 'use', 'used', 'make', 'made', 'get', 'got', 'here', 'there', 'one', 'two', 'first', 'last', 'best', 'top', 'way', 'ways',
  'guide', 'tutorial', 'official', 'docs', 'documentation', 'home', 'index', 'html', 'php', 'aspx', 'htm', 'www', 'com', 'org', 'net', 'io', 'dev', 'co', 'm',
]);

export const LOCALE_PROFILES: Record<LocaleId, LocaleProfile> = {
  'zh-CN': {
    id: 'zh-CN',
    segmenterLocale: 'zh-CN',
    stopwords: ZH_STOPWORDS,
    cjk: true,
    relevanceGateScale: 1,
  },
  en: {
    id: 'en',
    segmenterLocale: 'en',
    stopwords: EN_STOPWORDS,
    cjk: false,
    // 原打算七折（"英文没有 CJK 二元组兜底、余弦偏低"），扫描后不成立：
    // 门槛系数降到 0.3 也没有多放进一条，英文真正的短板在词形与同义召回，
    // 那是词袋模型的边界，不在门槛上。所以与中文同为 1，不再留无依据的旋钮。
    relevanceGateScale: 1,
  },
};

export const DEFAULT_LOCALE: LocaleId = 'zh-CN';

/** 把 navigator.language 之类的输入归一到一个受支持的语言包。 */
export function resolveLocaleId(input?: string | null): LocaleId {
  const raw = (input ?? '').toLowerCase();
  if (!raw) return DEFAULT_LOCALE;
  if (raw.startsWith('zh')) return 'zh-CN';
  if (raw.startsWith('en')) return 'en';
  // 未支持的语言先落到英文：它的分词规则最保守（按空格切），不会像 CJK 规则那样误伤。
  return 'en';
}

export function getLocaleProfile(locale?: string | null): LocaleProfile {
  return LOCALE_PROFILES[resolveLocaleId(locale)];
}
