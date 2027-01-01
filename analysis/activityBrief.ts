import type { ActivityBrief, HistoryRecord, InterestShiftItem, InterestTrendDirection, TopicBundle } from '../types';
import { canonicalizeUrl, isSearchEngineUrl } from './canonical';
import { buildTermVector, cosineSimilarity } from './textFeatures';
import { getLocalDayKey } from '../utils/date';
import { summarizeTodayDwell } from '../utils/dwell';

const DAY_MS = 86_400_000;

function getDayStart(ts: number): number {
  const d = new Date(ts);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

export function buildActivityBrief(
  records: HistoryRecord[],
  bundles: TopicBundle[],
  now = Date.now(),
): ActivityBrief {
  const todayStart = getDayStart(now);
  const todayKey = getLocalDayKey(now);
  const recentStart = now - 7 * DAY_MS;
  const previousStart = now - 14 * DAY_MS;
  const contentRecords = records.filter((record) => !isSearchEngineUrl(record.url));
  const todayDwell = summarizeTodayDwell(contentRecords, now);

  const todayUrls = new Set<string>();
  for (const record of contentRecords) {
    const hasTodayDwell = (record.dailyDwellMs?.[todayKey] ?? 0) > 0;
    if (record.lastVisitTime >= todayStart || hasTodayDwell) {
      try {
        todayUrls.add(canonicalizeUrl(record.url));
      } catch {
        todayUrls.add(record.url);
      }
    }
  }

  const activeBundles = bundles.filter((b) => b.topic.status !== 'archived' && b.topic.status !== 'paused');
  const topics = activeBundles.map((bundle) => {
    const domains = new Set(
      bundle.pages.filter((p) => !p.isSearchPage && !isSearchEngineUrl(p.url)).map((p) => p.domain),
    );
    return {
      key: bundle.topic.key,
      title: bundle.topic.title,
      centroid: bundle.topic.centroid,
      domains,
    };
  });

  let recentMatchedTotal = 0;
  let previousMatchedTotal = 0;
  const counts = new Map<string, { recent: number; previous: number }>();
  for (const topic of topics) counts.set(topic.key, { recent: 0, previous: 0 });

  for (const record of records) {
    if (record.lastVisitTime < previousStart || isSearchEngineUrl(record.url)) continue;
    let bestKey: string | null = null;
    let bestScore = 0;
    const vector = buildTermVector({ title: record.title, domain: record.domain });
    for (const topic of topics) {
      const score = (topic.domains.has(record.domain) ? 0.45 : 0) + cosineSimilarity(vector, topic.centroid);
      if (score >= 0.42 && score > bestScore) {
        bestScore = score;
        bestKey = topic.key;
      }
    }
    if (!bestKey) continue;
    const entry = counts.get(bestKey)!;
    if (record.lastVisitTime >= recentStart) {
      entry.recent += 1;
      recentMatchedTotal += 1;
    } else {
      entry.previous += 1;
      previousMatchedTotal += 1;
    }
  }

  const interestShifts: InterestShiftItem[] = topics
    .map((topic) => {
      const c = counts.get(topic.key)!;
      const recentShare = recentMatchedTotal > 0 ? c.recent / recentMatchedTotal : 0;
      const previousShare = previousMatchedTotal > 0 ? c.previous / previousMatchedTotal : 0;
      const shareDelta = c.recent > 0 ? recentShare - (previousMatchedTotal > 0 ? previousShare : recentShare) : -previousShare;
      let direction: InterestTrendDirection = 'steady';
      if (c.recent > 0 && c.previous === 0) direction = 'new';
      else if (shareDelta >= 0.05 || (c.previous > 0 && c.recent >= c.previous * 1.5 && shareDelta >= -0.05)) direction = 'rising';
      else if (shareDelta <= -0.08 || (c.previous >= 2 && c.recent <= c.previous * 0.5)) direction = 'cooling';
      return {
        topicKey: topic.key,
        title: topic.title,
        recentCount: c.recent,
        previousCount: c.previous,
        share: recentShare,
        shareDelta,
        direction,
      };
    })
    .filter((item) => item.recentCount > 0)
    .sort((a, b) => b.recentCount - a.recentCount || b.share - a.share)
    .slice(0, 5);

  const activeTopicCount = new Set(interestShifts.map((item) => item.topicKey)).size;
  const headlineParts: string[] = [];
  if (interestShifts.length > 0) {
    const topNames = interestShifts.slice(0, 3).map((item) => `「${item.title}」`);
    headlineParts.push(
      topNames.length > 1
        ? `近 7 天的注意力主要集中在 ${topNames.slice(0, -1).join('、')} 和 ${topNames[topNames.length - 1]}`
        : `近 7 天你主要在关注 ${topNames[0]}`,
    );
    const rising = interestShifts.find((item) => item.direction === 'new' || item.direction === 'rising');
    if (rising && interestShifts[0]!.topicKey !== rising.topicKey) {
      headlineParts.push(`${rising.direction === 'new' ? `「${rising.title}」是新出现的兴趣` : `「${rising.title}」占比正在上升`}`);
    } else if (interestShifts[0]!.direction === 'new') {
      headlineParts.push(`「${interestShifts[0]!.title}」是最近新出现的关注点`);
    }
  }

  const todayText = `今天已浏览 ${todayUrls.size} 个网页`;
  const headline =
    headlineParts.length > 0
      ? `${headlineParts.join('，')}。${todayText}。`
      : `${todayText}。多浏览几天后，这里会自动归纳你正在关注的方向。`;

  return {
    todayPageCount: todayUrls.size,
    todayDwellMs: todayDwell.ms,
    todayDwellExactMs: todayDwell.exactMs,
    todayDwellLegacyMs: todayDwell.legacyMs,
    todayDwellSource: todayDwell.source,
    activeTopicCount,
    interestShifts,
    headline,
  };
}
