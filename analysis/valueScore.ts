export interface ValueScoreInput {
  dwellMs: number;
  visitCount: number;
  fromSearch?: boolean;
  activeDays?: number;
  isSearchPage?: boolean;
}

export function computeValueScore(input: ValueScoreInput): { score: number; reasons: string[] } {
  const reasons: string[] = [];
  if (input.isSearchPage) {
    return { score: 5, reasons: ['搜索结果页仅作为检索意图证据'] };
  }

  let score = 18;
  const dwellSeconds = Math.max(0, input.dwellMs) / 1000;
  const dwellPoints = dwellSeconds > 0 ? Math.min(42, Math.log2(1 + dwellSeconds / 12) * 10) : 0;
  score += dwellPoints;
  if (dwellSeconds >= 120) reasons.push(`深度阅读约 ${Math.round(dwellSeconds / 60)} 分钟`);
  else if (dwellSeconds >= 30) reasons.push(`有效停留 ${Math.round(dwellSeconds)} 秒`);

  const visitPoints = Math.min(22, Math.log2(Math.max(1, input.visitCount)) * 7);
  score += visitPoints;
  if (input.visitCount >= 3) reasons.push(`非一次性访问（共访问 ${input.visitCount} 次）`);

  const days = input.activeDays ?? 1;
  if (days >= 2) {
    score += Math.min(10, (days - 1) * 4);
    reasons.push(`跨 ${days} 天回访`);
  }

  if (input.fromSearch) {
    score += 10;
    reasons.push('由主动搜索意图定位');
  }

  if (dwellSeconds > 0 && dwellSeconds < 8) {
    score -= 12;
    reasons.push('停留较短，权重已下调');
  }

  const bounded = Math.max(0, Math.min(100, Math.round(score)));
  if (reasons.length === 0) reasons.push('常规浏览记录');
  return { score: bounded, reasons };
}
