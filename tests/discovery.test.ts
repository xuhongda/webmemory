import { describe, expect, it } from 'vitest';
import { buildInterestProfile } from '../analysis/interestProfile';
import { scoreCandidates, selectDiverseRecommendations, makeExternalId } from '../analysis/discoveryScoring';
import {
  discoverFeedLinks,
  extractPageTitle,
  extractReadableText,
  hashText,
  parseFeedXml,
  parseSearchResultsHtml,
  summarizeContentChange,
} from '../analysis/contentParser';
import type { TopicBundle } from '../types';

function makeBundle(): TopicBundle {
  const now = Date.now();
  return {
    topic: {
      id: 1,
      key: 't_vec',
      title: '向量数据库 · Milvus',
      keywords: ['向量', '数据库', 'milvus', '检索'],
      centroid: { '向量': 0.4, '数据库': 0.3, 'milvus': 0.3 },
      status: 'active',
      goalNote: '对比 Milvus 与 Qdrant 在内存受限下的召回率',
      firstActiveAt: now - 10 * 86_400_000,
      lastActiveAt: now - 3_600_000,
      pageCount: 12,
      uniqueUrlCount: 4,
      totalDwellMs: 900_000,
      unresolvedSearches: 3,
      heatScore: 85,
      topQueries: [{ query: '向量数据库选型', count: 4 }],
      createdAt: now - 86_400_000,
      updatedAt: now,
    },
    pages: [
      {
        id: 1,
        topicId: 1,
        url: 'https://milvus.io/docs',
        canonicalUrl: 'https://milvus.io/docs',
        title: 'Milvus 向量数据库文档',
        domain: 'milvus.io',
        similarity: 1,
        valueScore: 80,
        valueReasons: [],
        dwellMs: 300_000,
        visitCount: 4,
        lastVisitTime: now,
        searchQueries: ['向量数据库选型'],
        isKeyPage: true,
        isSearchPage: false,
        updatedAt: now,
      },
    ],
  };
}

describe('Interest profile and discovery recommendation algorithms', () => {
  it('infers intent from goals, keywords and repeated searches and filters already-read URLs', () => {
    const profile = buildInterestProfile([makeBundle()], {});
    expect(profile.topicVectors.length).toBe(1);
    expect(profile.unresolvedQueries[0]?.query).toBe('向量数据库选型');
    expect(profile.preferredDomains['milvus.io']).toBeGreaterThan(0);

    const now = Date.now();
    const items = [
      { externalId: makeExternalId('https://blog.example.com/qdrant-mem'), url: 'https://blog.example.com/qdrant-mem', title: 'Milvus Qdrant 内存受限召回率基准对比', summary: '本文测试向量数据库在低内存下的检索性能与召回率', sourceTitle: '向量技术周刊', sourceDomain: 'blog.example.com', publishedAt: now - 2 * 86_400_000, sourceType: 'rss' as const },
      { externalId: makeExternalId('https://blog.example.com/qdrant-mem2'), url: 'https://blog.example.com/qdrant-mem2', title: '向量数据库选型：内存受限召回率深度评测（二）', summary: '继续对比 Milvus 与 Qdrant 向量检索召回率', sourceTitle: '向量技术周刊', sourceDomain: 'blog.example.com', publishedAt: now - 1 * 86_400_000, sourceType: 'rss' as const },
      { externalId: makeExternalId('https://milvus.io/docs'), url: 'https://milvus.io/docs?utm_source=rss', title: 'Milvus 向量数据库文档（已读过带参数版本）', summary: '向量数据库文档', sourceTitle: 'milvus.io', sourceDomain: 'milvus.io', publishedAt: now, sourceType: 'rss' as const },
      { externalId: makeExternalId('https://cooking.example.com/cake'), url: 'https://cooking.example.com/cake', title: '巧克力蛋糕烘焙食谱与烤箱温度', summary: '黄油面粉打发烘焙甜点做法', sourceTitle: '美食家', sourceDomain: 'cooking.example.com', publishedAt: now, sourceType: 'rss' as const },
    ];
    const scored = scoreCandidates(items, profile, new Set(['https://milvus.io/docs']), now);
    expect(scored.length).toBe(2);
    expect(scored.every((item) => item.reasons.length > 0)).toBe(true);
    expect(scored.some((item) => item.title.includes('蛋糕'))).toBe(false);
    expect(scored.some((item) => item.reasons.some((r) => r.includes('向量数据库选型')))).toBe(true);

    // Penalize negative feedback terms.
    const negativeProfile = buildInterestProfile([makeBundle()], { 'https://example.com/bad': 'down' });
    expect(Object.keys(negativeProfile.termWeights).length).toBeGreaterThan(0);
  });

  it('falls back to valid source items when the profile is empty instead of returning an empty list', () => {
    const now = Date.now();
    const profile = buildInterestProfile([]);
    const base = { summary: '近期值得关注的科技与产品动态', sourceTitle: '科技周刊', sourceDomain: 'news.example.com', sourceType: 'rss' as const, publishedAt: now - 3_600_000 };
    const items = [
      { ...base, externalId: makeExternalId('https://news.example.com/daily'), url: 'https://news.example.com/daily', title: '全球科技与产品趋势每周观察' },
      { ...base, externalId: makeExternalId('https://news.example.com/dup'), url: 'https://news.example.com/dup', title: '全球科技与产品趋势每周观察！' },
      { ...base, externalId: makeExternalId('https://news.example.com/seen'), url: 'https://news.example.com/seen', title: '已经读过的旧文章标题' },
      { ...base, externalId: makeExternalId('http://127.0.0.1/internal'), url: 'http://127.0.0.1/internal', title: '内网地址文章标题' },
    ];
    const scored = scoreCandidates(items, profile, new Set(['https://news.example.com/seen']), now);
    expect(scored).toHaveLength(1);
    expect(scored[0]!.url).toBe('https://news.example.com/daily');
    expect(scored[0]!.score).toBeGreaterThanOrEqual(20);
    expect(scored[0]!.reasons[0]).toContain('科技周刊');
  });

  it('applies MMR diversity and per-domain caps', () => {
    const base = { summary: '', sourceType: 'rss' as const, publishedAt: Date.now(), score: 80, reasons: ['r'] };
    const items = [
      { ...base, externalId: '1', url: 'https://a.com/1', title: '向量数据库索引', sourceDomain: 'a.com', sourceTitle: 'A' },
      { ...base, externalId: '2', url: 'https://a.com/2', title: '向量数据库索引详解', sourceDomain: 'a.com', sourceTitle: 'A' },
      { ...base, externalId: '3', url: 'https://b.com/3', title: '分布式数据库事务一致性', sourceDomain: 'b.com', sourceTitle: 'B' },
    ];
    const chosen = selectDiverseRecommendations(items, 3, 0.6);
    expect(chosen.length).toBe(3);
    expect(chosen[0]!.url).not.toBe(chosen[1]!.url);
    expect(chosen.some((item) => item.externalId === '3')).toBe(true);
  });
});

describe('Feed/HTML parsing and content diff (DOM-free)', () => {
  it('parses RSS items and Atom entries with CDATA, entities and relative links', () => {
    const rss = `<?xml version="1.0"?><rss><channel>
      <item><title><![CDATA[向量检索 &amp; RAG 实战]]></title><link>https://a.example/post/1</link><pubDate>Wed, 30 Dec 2026 10:00:00 GMT</pubDate><description>&lt;p&gt;摘要内容&lt;/p&gt;</description></item>
      <item><title>重复带参数</title><link>https://a.example/post/1?utm_source=rss</link></item>
    </channel></rss>`;
    const parsedRss = parseFeedXml(rss, 'https://a.example/feed.xml');
    expect(parsedRss.length).toBe(1);
    expect(parsedRss[0]!.title).toContain('RAG 实战');
    expect(parsedRss[0]!.summary).toBe('摘要内容');
    expect(parsedRss[0]!.publishedAt).toBeGreaterThan(0);

    const atom = `<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom">
      <entry><title>Atom 文章标题</title><link rel="alternate" href="/posts/42"/><updated>2026-12-31T08:00:00Z</updated><summary>Atom 摘要</summary></entry>
    </feed>`;
    const parsedAtom = parseFeedXml(atom, 'https://blog.example.org/feed/');
    expect(parsedAtom.length).toBe(1);
    expect(parsedAtom[0]!.url).toBe('https://blog.example.org/posts/42');
  });

  it('picks a cover image from media tags or the first body image and skips trackers', () => {
    const withEnclosure = `<rss><channel><item>
      <title>带附件的条目</title><link>https://a.example/post/2</link>
      <enclosure url="https://cdn.example.org/cover.jpg" type="image/jpeg" length="2048"/>
      <description><![CDATA[<img src="https://cdn.example.org/body.jpg" />]]></description>
    </item></channel></rss>`;
    expect(parseFeedXml(withEnclosure, 'https://a.example/feed.xml')[0]!.imageUrl).toBe('https://cdn.example.org/cover.jpg');

    const audioOnly = `<rss><channel><item>
      <title>只有音频附件</title><link>https://a.example/post/3</link>
      <enclosure url="https://cdn.example.org/ep.mp3" type="audio/mpeg"/>
      <description><![CDATA[<p>前言</p><img src="/img/hero.png" />]]></description>
    </item></channel></rss>`;
    expect(parseFeedXml(audioOnly, 'https://a.example/feed.xml')[0]!.imageUrl).toBe('https://a.example/img/hero.png');

    const trackerOnly = `<rss><channel><item>
      <title>只有统计像素</title><link>https://c.example/post/4</link>
      <description><![CDATA[<img src="https://www.google-analytics.com/collect?x=1" /><img src="https://c.example/pixel.gif" />]]></description>
    </item></channel></rss>`;
    expect(parseFeedXml(trackerOnly, 'https://c.example/feed.xml')[0]!.imageUrl).toBeUndefined();
  });

  it('discovers RSS links from HTML head regardless of attribute order', () => {
    const html = `<html><head>
      <link href="/feed.xml" type="application/rss+xml" rel="alternate" title="RSS" />
      <link rel="alternate" type="application/atom+xml" href='https://example.org/atom.xml'/>
      <link rel="stylesheet" type="text/css" href="/style.css"/>
    </head><body></body></html>`;
    expect(discoverFeedLinks(html, 'https://example.org/blog/')).toEqual([
      'https://example.org/feed.xml',
      'https://example.org/atom.xml',
    ]);
  });

  it('extracts clean main text ignoring scripts/nav/footer and summarizes meaningful changes', async () => {
    const v1 = `<html><head><title>示例页面 - 站点名</title><script>track("pv")</script><style>body{color:red}</style></head>
      <body><nav>首页 产品 登录</nav><article><h1>向量数据库月报</h1><p>本月发布了索引压缩的新版本，内存占用降低百分之三十。</p></article>
      <footer>版权所有 联系邮箱</footer></body></html>`;
    const v2 = `<html><head><title>示例页面 - 站点名</title><script>track("pv2")</script></head>
      <body><nav>首页 产品 登录</nav><article><h1>向量数据库月报</h1><p>本月发布了索引压缩的新版本，内存占用降低百分之三十。</p><p>另外新增了分布式磁盘索引 beta 功能，支持千亿级向量扩展。</p></article><footer>版权所有</footer></body></html>`;
    const t1 = extractReadableText(v1);
    const t2 = extractReadableText(v2);
    expect(extractPageTitle(v1)).toBe('示例页面 - 站点名');
    expect(t1).not.toContain('track(');
    expect(t1).not.toContain('首页 产品');
    expect(t1).not.toContain('color:red');
    expect(await hashText(t1)).not.toBe(await hashText(t2));
    const summary = summarizeContentChange(t1, t2);
    expect(summary).toContain('新增内容');
    expect(summary).toContain('分布式磁盘索引');
  });

  it('parses DuckDuckGo uddg redirect links and Bing b_algo blocks', () => {
    const ddg = `<a rel="nofollow" class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com%2Farticle%3Fa%3D1%26utm_source%3Dddg">向量检索实战指南</a>`;
    const ddgRes = parseSearchResultsHtml(ddg, 'duckduckgo');
    expect(ddgRes.length).toBe(1);
    expect(ddgRes[0]!.url).toBe('https://example.com/article?a=1');

    const bing = `<li class="b_algo"><h2><a href="https://learn.example.com/db">数据库学习路线</a></h2><p>系统的数据库索引原理教程</p></li>`;
    const bingRes = parseSearchResultsHtml(bing, 'bing');
    expect(bingRes.length).toBe(1);
    expect(bingRes[0]!.summary).toContain('数据库索引');
  });
});
