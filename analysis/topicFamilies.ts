import type { LocaleId } from './localeProfile';

/**
 * 题材家族：热点打散、屏蔽与亲和度反馈都用同一套家族名，避免每个模块各立一套词表。
 * 家族粒度故意粗——太细会让「每类先取一条」退化成没有约束。
 */
export const TOPIC_FAMILIES = [
  'AI与编程',
  '科技数码',
  '教育学习',
  '科学与研究',
  '商业职场',
  '社会民生',
  '健康医疗',
  '文化历史',
  '体育',
  '娱乐明星',
  '情感生活',
  '其他',
] as const;

export type TopicFamily = (typeof TOPIC_FAMILIES)[number];

export const FALLBACK_FAMILY: TopicFamily = '其他';

interface FamilyRule {
  family: TopicFamily;
  keywords: readonly string[];
}

/** 关键词按顺序匹配，越靠前的家族优先级越高（AI/编程先于泛科技）。 */
const FAMILY_RULES: readonly FamilyRule[] = [
  {
    family: 'AI与编程',
    keywords: [
      'ai', '人工智能', '大模型', '机器学习', '深度学习', 'chatgpt', 'openai', 'claude', 'gemini',
      '智能体', 'agent', '算法', '程序员', '编程', '代码', '开源', '前端', '后端', '数据库',
      'python', 'java', 'rust', 'gpu', '模型训练', '推理',
    ],
  },
  {
    family: '科技数码',
    keywords: ['科技', '芯片', '手机', '数码', '苹果', 'iphone', '华为', '小米', '电脑', '硬件', '机器人', '卫星', '新能源车', '电动车', '自动驾驶'],
  },
  {
    family: '教育学习',
    keywords: ['教育', '教师', '老师', '学生', '高考', '中考', '考研', '学校', '课堂', '作业', '教材', '招生', '双减', '双减政策', '留学', '论文', '大学'],
  },
  {
    family: '科学与研究',
    keywords: ['科学', '物理', '化学', '生物', '数学', '天文', '量子', '医学研究', 'nature', '论文', '实验', '考古', '航天', '气候'],
  },
  {
    family: '商业职场',
    keywords: ['公司', '商业', '创业', '融资', '上市', '裁员', '职场', '招聘', '薪资', '就业', '经济', '消费', '房价', '股市', '基金', '理财'],
  },
  {
    family: '社会民生',
    keywords: ['社会', '政策', '民生', '城市', '交通', '地铁', '高铁', '天气', '台风', '暴雨', '事故', '案件', '通报', '警方', '法院', '物业', '养老', '社保', '公积金'],
  },
  {
    family: '健康医疗',
    keywords: ['健康', '疾病', '医院', '医生', '养生', '减肥', '睡眠', '疫苗', '药物', '癌', '血压', '血糖', '中医', '心理'],
  },
  {
    family: '文化历史',
    keywords: ['历史', '文化', '读书', '书单', '博物馆', '电影', '音乐', '艺术', '设计', '文学', '诗词', '纪录片', '游戏'],
  },
  {
    family: '体育',
    keywords: ['体育', '足球', '篮球', '奥运', '世界杯', 'nba', 'cba', '乒乓', '网球', '马拉松', '球队'],
  },
  {
    family: '娱乐明星',
    keywords: ['明星', '娱乐圈', '综艺', '偶像', '热搜', '恋情', '官宣', '塌房', '粉丝', '演唱会', '剧组', '绯闻', '网红'],
  },
  {
    family: '情感生活',
    keywords: ['情感', '婚姻', '恋爱', '相亲', '彩礼', '婆媳', '离婚', '家庭', '育儿', '星座', '塔罗'],
  },
];

/**
 * 默认屏蔽的家族：不再出厂硬砍任何正常题材。
 * 抖音／小红书／微博热榜里娱乐、影视、情感生活本来就是大众口味的主体，用户明确要求
 * 「大平台的内容符合大众口味，给用户看、让用户自己选」，不用产品定位替用户砍内容。
 * 保留导出兼容旧调用；用户个人的屏蔽仍通过「屏蔽主题 / 点踩」生效。
 */
export const BLOCKED_HOT_FAMILIES: readonly TopicFamily[] = [];

/** 单条命中即丢的关键词：伤亡个案、灾难细节、涉隐私的通报类标题。 */
export const BLOCKED_HOT_KEYWORDS: readonly string[] = [
  '遇难', '身亡', '死亡', '猝死', '坠亡', '自杀', '砍人', '伤人', '强奸', '猥亵', '拐卖',
  '惨案', '遗体', '尸体', '失联', '遇害', '投毒', '灭门', '血案',
];

/**
 * 英文关键词表：家族名仍是同一套（跨语言共用，屏蔽与亲和度才能一致），
 * 只是把「中文标题怎么判断」换成「英文标题怎么判断」。
 */
const FAMILY_RULES_EN: readonly FamilyRule[] = [
  {
    family: 'AI与编程',
    keywords: ['ai', 'artificial intelligence', 'machine learning', 'deep learning', 'chatgpt', 'openai', 'claude', 'gemini', 'llm', 'agent', 'algorithm', 'programmer', 'programming', 'code', 'coding', 'open source', 'frontend', 'backend', 'database', 'python', 'java', 'rust', 'gpu', 'training'],
  },
  {
    family: '科技数码',
    keywords: ['tech', 'technology', 'chip', 'chips', 'smartphone', 'iphone', 'android', 'gadget', 'hardware', 'robot', 'robotics', 'satellite', 'ev', 'electric vehicle', 'self-driving', 'autonomous'],
  },
  {
    family: '教育学习',
    keywords: ['education', 'teacher', 'teacher', 'student', 'students', 'school', 'classroom', 'homework', 'curriculum', 'college', 'university', 'admission', 'scholarship', 'exam', 'study'],
  },
  {
    family: '科学与研究',
    keywords: ['science', 'physics', 'chemistry', 'biology', 'math', 'astronomy', 'quantum', 'research', 'experiment', 'archaeology', 'space', 'nasa', 'climate', 'study finds'],
  },
  {
    family: '商业职场',
    keywords: ['company', 'business', 'startup', 'funding', 'ipo', 'layoff', 'layoffs', 'workplace', 'hiring', 'salary', 'jobs', 'economy', 'market', 'stocks', 'inflation', 'housing price'],
  },
  {
    family: '社会民生',
    keywords: ['society', 'policy', 'city', 'transit', 'subway', 'weather', 'storm', 'flood', 'accident', 'court', 'police', 'lawsuit', 'pension', 'social security', 'property'],
  },
  {
    family: '健康医疗',
    keywords: ['health', 'disease', 'hospital', 'doctor', 'diet', 'weight loss', 'sleep', 'vaccine', 'drug', 'cancer', 'blood pressure', 'mental health', 'therapy'],
  },
  {
    family: '文化历史',
    keywords: ['history', 'culture', 'books', 'book', 'reading', 'museum', 'movie', 'film', 'music', 'art', 'design', 'literature', 'poetry', 'documentary', 'gaming', 'game'],
  },
  {
    family: '体育',
    keywords: ['sports', 'football', 'soccer', 'basketball', 'olympic', 'olympics', 'world cup', 'nba', 'nfl', 'tennis', 'marathon', 'team', 'coach'],
  },
  {
    family: '娱乐明星',
    keywords: ['celebrity', 'celebrities', 'entertainment', 'reality show', 'idol', 'gossip', 'singer', 'actor', 'actress', 'concert', 'red carpet', 'influencer', 'breakup', 'dating rumor'],
  },
  {
    family: '情感生活',
    keywords: ['relationship', 'relationships', 'marriage', 'married', 'divorce', 'dating', 'wedding', 'bride price', 'in-laws', 'parenting', 'family life', 'horoscope', 'astrology'],
  },
];

const BLOCKED_HOT_KEYWORDS_EN: readonly string[] = [
  'killed', 'dead', 'death', 'died', 'suicide', 'murder', 'stabbing', 'stabbed', 'rape', 'assault', 'abuse', 'kidnapped', 'corpse', 'massacre', 'poisoning', 'missing',
];

function normalize(text: string): string {
  return text.toLowerCase().replace(/\s+/g, ' ').trim();
}

/**
 * 短英文关键词（如 ai、cba）必须整词命中，否则 "ai" 会命中 "said"、"baidu" 之外的各种词，
 * 把无关标题错误归到 AI 家族。
 */
function matchesKeyword(normalized: string, keyword: string): boolean {
  const key = normalize(keyword);
  if (!key) return false;
  if (/^[a-z0-9]+$/.test(key) && key.length <= 3) {
    return new RegExp(`(^|[^a-z0-9])${key}([^a-z0-9]|$)`, 'i').test(normalized);
  }
  return normalized.includes(key);
}

/** 按关键词把一段标题归到一个题材家族；命中不到就落到「其他」。 */
export function resolveTopicFamily(
  text: string,
  fallback: TopicFamily = FALLBACK_FAMILY,
  locale: LocaleId = 'zh-CN',
): TopicFamily {
  const normalized = normalize(text);
  if (!normalized) return fallback;
  for (const rule of locale === 'en' ? FAMILY_RULES_EN : FAMILY_RULES) {
    for (const keyword of rule.keywords) {
      if (matchesKeyword(normalized, keyword)) return rule.family;
    }
  }
  return fallback;
}

/** 命中屏蔽家族或敏感关键词的条目在入池前就被丢掉，不靠界面层隐藏。 */
export function isBlockedHotTopic(
  text: string,
  family: TopicFamily,
  blockedFamilies: readonly TopicFamily[] = BLOCKED_HOT_FAMILIES,
  blockedKeywords?: readonly string[],
  locale: LocaleId = 'zh-CN',
): boolean {
  if (blockedFamilies.includes(family)) return true;
  const keywords = blockedKeywords ?? (locale === 'en' ? BLOCKED_HOT_KEYWORDS_EN : BLOCKED_HOT_KEYWORDS);
  const normalized = normalize(text);
  return keywords.some((keyword) => matchesKeyword(normalized, keyword));
}
