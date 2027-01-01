export interface HighlightSegment {
  text: string;
  highlighted: boolean;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function getHighlightTerms(query: string): string[] {
  const clean = query.trim().toLowerCase();
  if (!clean) return [];
  const terms = new Set<string>();
  for (const part of clean.split(/\s+/)) {
    if (!part) continue;
    terms.add(part);
    const segments = part.match(/[\u4e00-\u9fff]+|[a-z0-9]+/g) ?? [];
    for (const segment of segments) {
      if (segment.length >= 2 || segments.length === 1) terms.add(segment);
      if (/^[\u4e00-\u9fff]+$/.test(segment) && segment.length > 2) {
        for (let i = 0; i + 2 <= segment.length; i++) terms.add(segment.slice(i, i + 2));
      }
    }
  }
  return Array.from(terms).filter(Boolean).sort((a, b) => b.length - a.length).slice(0, 24);
}

export function createHighlightSegments(text: string, query: string): HighlightSegment[] {
  const terms = getHighlightTerms(query);
  if (terms.length === 0 || !text) return [{ text, highlighted: false }];
  const pattern = new RegExp(`(${terms.map(escapeRegExp).join('|')})`, 'gi');
  const segments: HighlightSegment[] = [];
  let lastIndex = 0;
  for (const match of text.matchAll(pattern)) {
    const index = match.index ?? 0;
    const value = match[0];
    if (index > lastIndex) segments.push({ text: text.slice(lastIndex, index), highlighted: false });
    segments.push({ text: value, highlighted: true });
    lastIndex = index + value.length;
  }
  if (lastIndex < text.length) segments.push({ text: text.slice(lastIndex), highlighted: false });
  return segments.length > 0 ? segments : [{ text, highlighted: false }];
}
