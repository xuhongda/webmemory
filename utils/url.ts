export function isSupportedWebUrl(value: unknown): value is string {
  if (typeof value !== 'string' || !value.trim() || value.length > 8192) return false;
  try {
    const parsed = new URL(value);
    return (parsed.protocol === 'http:' || parsed.protocol === 'https:') && Boolean(parsed.hostname);
  } catch {
    return false;
  }
}

export function getDomainFromUrl(url: string): string {
  try {
    const parsed = new URL(url);
    return parsed.hostname.toLowerCase().replace(/\.$/, '') || parsed.protocol.replace(':', '');
  } catch {
    return 'unknown';
  }
}

export function normalizeDomainRule(rule: string): string {
  return rule
    .trim()
    .toLowerCase()
    .replace(/^[a-z][a-z0-9+.-]*:\/\//, '')
    .split('/')[0]
    ?.replace(/:\d+$/, '')
    .replace(/^\*\./, '')
    .replace(/^\./, '')
    .replace(/\.$/, '') ?? '';
}

export function isDomainExcluded(domain: string, excludedDomains: readonly string[]): boolean {
  const normalizedDomain = domain.toLowerCase();
  return excludedDomains.some((rawRule) => {
    const rule = normalizeDomainRule(rawRule);
    return Boolean(rule) && (normalizedDomain === rule || normalizedDomain.endsWith(`.${rule}`));
  });
}

export function normalizeTitle(title: string | undefined, url: string): string {
  const clean = title?.replace(/\s+/g, ' ').trim();
  return (clean || url).slice(0, 2000);
}
