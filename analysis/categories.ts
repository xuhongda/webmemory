import type { DiscoverCategoryId } from '../types';

export interface DiscoverCategoryOption {
  id: DiscoverCategoryId;
  label: string;
}

export const DISCOVER_CATEGORIES: DiscoverCategoryOption[] = [
  { id: 'all', label: '全部' },
  { id: 'ai', label: 'AI 与人工智能' },
  { id: 'software', label: '软件开发' },
  { id: 'science', label: '数学与科学' },
  { id: 'industry', label: '行业动态' },
  { id: 'other', label: '其他兴趣主题' },
];

type NonAllCategory = Exclude<DiscoverCategoryId, 'all'>;
type KeywordCategory = Exclude<NonAllCategory, 'other'>;

const CATEGORY_KEYWORDS: Record<KeywordCategory, string[]> = {
  ai: [
    'ai', '人工智能', '大模型', '大语言模型', 'llm', 'gpt', 'claude', 'gemini', 'deepseek', 'openai', 'anthropic',
    '机器学习', '深度学习', '神经网络', 'transformer', '智能体', 'agent', '多模态', '向量', 'rag', '检索增强',
    '微调', '推理模型', '训练模型', '生成式', '提示词', 'prompt', 'embedding', 'llama', 'qwen', '扩散模型',
  ],
  software: [
    '软件开发', '编程', '代码', '开发者', '前端', '后端', '架构', '开源', 'open source', 'github', 'javascript',
    'typescript', 'python', 'rust', 'golang', 'java', 'react', 'vue', 'node', 'sdk', 'api', '数据库', '部署',
    'devops', 'linux', 'docker', 'kubernetes', '编译器', '程序', '算法', '测试', '框架', '工程化', '重构',
  ],
  science: [
    '数学', '物理', '化学', '生物', '科学', '论文', '研究', '实验', '理论', 'paper', 'research', 'math',
    'physics', 'biology', 'chemistry', '量子', '统计', '概率', '证明', 'theorem', '天文', '医学', '神经科学',
    '几何', '代数', '微积分', '数据分析',
  ],
  industry: [
    '行业', '市场', '商业', '公司', '创业', '融资', '财报', '产业', '政策', '监管', '经济', '趋势', '收购',
    '投资', 'business', 'market', 'industry', 'startup', 'funding', 'revenue', 'enterprise', '报告', '观察',
    '发布会', '商业模式', '营收', '裁员', '上市',
  ],
};

function countMatches(haystack: string, keywords: string[]): number {
  let score = 0;
  for (const keyword of keywords) {
    if (!keyword) continue;
    if (haystack.includes(keyword)) score += keyword.length >= 4 ? 2 : 1;
  }
  return score;
}

export function classifyContentCategory(title: string, summary = '', topicTitle = ''): NonAllCategory {
  const haystack = `${title} ${summary} ${topicTitle}`.toLowerCase();
  if (!haystack.trim()) return 'other';

  let best: NonAllCategory = 'other';
  let bestScore = 0;
  const order: KeywordCategory[] = ['ai', 'software', 'science', 'industry'];
  for (const category of order) {
    const score = countMatches(haystack, CATEGORY_KEYWORDS[category]);
    if (score > bestScore) {
      best = category;
      bestScore = score;
    }
  }
  return best;
}

export function getDiscoverCategoryLabel(id: DiscoverCategoryId): string {
  return DISCOVER_CATEGORIES.find((item) => item.id === id)?.label ?? '其他兴趣主题';
}
