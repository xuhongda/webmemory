import { cosineSimilarity } from './textFeatures';

export function precisionAtK(rankedIds: string[], relevantIds: ReadonlySet<string>, k: number): number {
  if (k <= 0) return 0;
  let hits = 0;
  for (const id of rankedIds.slice(0, k)) if (relevantIds.has(id)) hits += 1;
  return hits / k;
}

export function ndcgAtK(rankedIds: string[], relevantIds: ReadonlySet<string>, k: number): number {
  if (k <= 0 || relevantIds.size === 0) return 0;
  let dcg = 0;
  rankedIds.slice(0, k).forEach((id, index) => {
    if (relevantIds.has(id)) dcg += 1 / Math.log2(index + 2);
  });
  let idcg = 0;
  const idealHits = Math.min(k, relevantIds.size);
  for (let i = 0; i < idealHits; i += 1) idcg += 1 / Math.log2(i + 2);
  return idcg === 0 ? 0 : dcg / idcg;
}

export function coverage(
  selected: Array<{ sourceDomain: string }>,
  pool: Array<{ sourceDomain: string }>,
): number {
  const poolDomains = new Set(pool.map((item) => item.sourceDomain).filter(Boolean));
  if (poolDomains.size === 0) return 0;
  const covered = new Set(selected.map((item) => item.sourceDomain).filter((domain) => poolDomains.has(domain)));
  return covered.size / poolDomains.size;
}

export function diversityScore(vectors: Array<Record<string, number>>): number {
  if (vectors.length < 2) return 0;
  let pairCount = 0;
  let distanceSum = 0;
  for (let i = 0; i < vectors.length; i += 1) {
    for (let j = i + 1; j < vectors.length; j += 1) {
      distanceSum += 1 - Math.max(0, Math.min(1, cosineSimilarity(vectors[i]!, vectors[j]!)));
      pairCount += 1;
    }
  }
  return distanceSum / pairCount;
}

export function repetitionRate(rankedUrls: string[], knownUrls: ReadonlySet<string>, k: number): number {
  const top = rankedUrls.slice(0, k);
  if (top.length === 0) return 0;
  return top.filter((url) => knownUrls.has(url)).length / top.length;
}
