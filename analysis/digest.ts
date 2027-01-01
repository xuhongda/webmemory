import type { DigestMetrics, InsightCard } from '../types';
import type { TopicAggregate } from './clustering';

export interface DigestInput {
  metrics: DigestMetrics;
  topics: TopicAggregate[];
  cards: InsightCard[];
}

export function buildDigestSummary({ metrics, topics, cards }: DigestInput): string {
  const activeTopics = topics.slice(0, 3);
  const lines: string[] = [];
  const reduction = Math.max(0, Math.round(metrics.reductionRatio * 100));

  if (activeTopics.length > 0) {
    lines.push(`近期注意力主要集中在「${activeTopics.map((t) => t.title).join('」、「')}」等 ${metrics.topicCount} 个主题上。`);
  } else {
    lines.push('当前还没有形成明确的主题聚合，随着浏览记录积累会自动归纳研究线索。');
  }

  if (metrics.rawRecordCount > 0) {
    lines.push(
      `统计窗口内共有 ${metrics.rawRecordCount} 条原始记录，经 URL 规范化与主题归并后收敛为 ${metrics.canonicalPageCount} 个去重网页（重合压缩约 ${reduction}%）。`,
    );
  }

  const unresolved = topics.filter((t) => t.unresolvedSearches > 0).sort((a, b) => b.unresolvedSearches - a.unresolvedSearches)[0];
  if (unresolved) {
    lines.push(`发现 ${metrics.unresolvedTopicCount} 个存在重复搜索意图的主题，其中「${unresolved.topQueries[0]?.query ?? unresolved.title}」最值得关注，建议优先查看「未完成的检索意图」推荐。`);
  } else if (cards.length > 0) {
    const top = cards[0]!;
    lines.push(`今日建议：${top.title}（${top.actionLabel}）。`);
  }

  lines.push('说明：以上内容仅基于本地标题、域名、检索词与前台停留时长计算，未读取网页正文，属于“线索复盘”而非全文摘要。');
  return lines.join('\n');
}
