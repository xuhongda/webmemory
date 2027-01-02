import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WebMemoryDatabase } from '../database/db';
import { SettingsRepository } from '../database/settingsRepository';
import { HotSourceService } from '../services/hotSourceService';
import {
  HOT_PLATFORM_LABELS,
  cleanXiaohongshuTitle,
  parseBilibiliList,
  parseXiaohongshuState,
  parseZhihuHot,
  relaxJsLiteralToJson,
} from '../collectors/hotFeed';
import type { InterestProfile } from '../analysis/interestProfile';
import type { HotPlatformId } from '../types';

vi.mock('../collectors/hotFeed', async () => {
  const actual = await vi.importActual<typeof import('../collectors/hotFeed')>('../collectors/hotFeed');
  return { ...actual, fetchHotList: vi.fn() };
});

const { fetchHotList } = await import('../collectors/hotFeed');
const fetchHotListMock = vi.mocked(fetchHotList);

const dbs: WebMemoryDatabase[] = [];
function makeDb(name: string) {
  const db = new WebMemoryDatabase(`${name}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`);
  dbs.push(db);
  return db;
}

afterEach(async () => {
  fetchHotListMock.mockReset();
  await Promise.all(dbs.splice(0).map((db) => db.delete()));
});

function emptyProfile(): InterestProfile {
  return {
    termWeights: {},
    negativeWeights: {},
    topicVectors: [],
    unresolvedQueries: [],
    preferredDomains: {},
  };
}

const ZHIHU_FIXTURE = JSON.stringify({
  data: [
    {
      target: {
        id: 2122273599398614875,
        url: 'https://api.zhihu.com/questions/2122273599398614875',
        title: '美国对伊朗发动新一轮大规模空袭，德黑兰传出若干爆炸声',
        excerpt: '央视记者当地时间 1 月 1 日获悉，美国已下令发动新一轮空袭。',
        children: [{ thumbnail: '//picx.zhimg.com/v2-abc.png' }],
      },
    },
    { target: { id: 2, url: 'https://api.zhihu.com/questions/2', title: '第二个问题', excerpt: '' } },
  ],
});

const BILIBILI_POPULAR_FIXTURE = JSON.stringify({
  code: 0,
  data: {
    list: [
      {
        bvid: 'BV1ok2tzgE5k',
        title: '普通人生活存档指南',
        pic: 'http://i1.hdslb.com/bfs/archive/aab07172.jpg',
        desc: '把一天压缩成 30 秒',
        owner: { name: '波比-新派观察' },
      },
      { bvid: 'BV1ok2tzgE5k', title: '重复的 bvid 应当被丢掉', pic: '' },
    ],
  },
});

const BILIBILI_RANKING_FIXTURE = JSON.stringify({
  code: 0,
  data: [
    { bvid: 'BV1w42tzHE9j', title: '《真正の信息位》', pic: '//i2.hdslb.com/b.jpg', author: '伤心欲茄' },
  ],
});

const XHS_FIXTURE = `<html><head><script>window.__INITIAL_STATE__={"feed":{"feeds":[
{"id":"6a85231600000000050283d8","xsecToken":"ABFN0Q22xrg9nF103b/z8=","noteCard":{"displayTitle":"不能承受之重升学宴 [捂脸R][哭惹R] #生活日常#","type":undefined,"cover":{"urlDefault":"http://sns-webpic-qc.xhscdn.com/a.jpg"},"user":{"nickname":"小 A"}}},
{"id":"6a85231600000000050283d8","noteCard":{"displayTitle":"同一条笔记不重复","cover":{"urlDefault":""}}}
]}}</script></head><body></body></html>`;

describe('hot feed parsers', () => {
  it('知乎换成 api.zhihu.com 之后仍然给出问答标题、摘录与配图', () => {
    const items = parseZhihuHot(ZHIHU_FIXTURE);
    expect(items).toHaveLength(2);
    expect(items[0]!.platform).toBe('zhihu');
    expect(items[0]!.url).toBe('https://www.zhihu.com/question/2122273599398614875');
    // 榜单常给 // 开头的图片地址，落地前必须升到 https
    expect(items[0]!.coverUrl).toBe('https://picx.zhimg.com/v2-abc.png');
    expect(items[0]!.summary).toContain('央视记者');
    expect(items[1]!.coverUrl).toBeUndefined();
  });

  it('B站热门是作品级：带 bvid、封面与 UP 主，重复 bvid 只留一条', () => {
    const items = parseBilibiliList(BILIBILI_POPULAR_FIXTURE);
    expect(items).toHaveLength(1);
    expect(items[0]!.url).toBe('https://www.bilibili.com/video/BV1ok2tzgE5k');
    expect(items[0]!.coverUrl).toBe('https://i1.hdslb.com/bfs/archive/aab07172.jpg');
    expect(items[0]!.author).toBe('波比-新派观察');
    expect(items[0]!.summary).toBe('把一天压缩成 30 秒');
  });

  it('B站旧版排行榜的 data 直接是数组，也要能读', () => {
    const items = parseBilibiliList(BILIBILI_RANKING_FIXTURE);
    expect(items).toHaveLength(1);
    expect(items[0]!.externalId).toBe('bilibili:BV1w42tzHE9j');
    expect(items[0]!.author).toBe('伤心欲茄');
  });

  it('B站返回非 0 code 时报错，交给调用方停用', () => {
    expect(() => parseBilibiliList(JSON.stringify({ code: -352, data: null }))).toThrow();
  });

  it('小红书发现页首屏：清掉表情占位与话题标签，链接带 xsec_token', () => {
    const items = parseXiaohongshuState(XHS_FIXTURE);
    expect(items).toHaveLength(1);
    expect(items[0]!.title).toBe('不能承受之重升学宴');
    expect(items[0]!.author).toBe('小 A');
    expect(items[0]!.coverUrl).toBe('https://sns-webpic-qc.xhscdn.com/a.jpg');
    expect(items[0]!.url).toContain('/explore/6a85231600000000050283d8?xsec_token=');
    expect(items[0]!.url).toContain('xsec_source=pc_feed');
  });

  it('小红书没有内联状态时抛错，而不是返回空列表', () => {
    expect(() => parseXiaohongshuState('<html><body>需要登录</body></html>')).toThrow();
  });

  it('标题清洗只去表情占位与话题标签，不动正常文字', () => {
    expect(cleanXiaohongshuTitle('[笑哭R]今天面试被问倒了 #求职#')).toBe('今天面试被问倒了');
  });

  it('小红书状态脚本里的 JS 字面量（new Set/!1/undefined）不会被当成格式错误', () => {
    const html = `<html><script>window.__INITIAL_STATE__={"feed":{"isFetching":!1,"feeds":[
{"id":"abc","noteCard":{"displayTitle":"真实页面会写 new Set","cover":{"urlDefault":""}}}
],"validIds":new Set([]),"undo":undefined}}</script></html>`;
    const items = parseXiaohongshuState(html);
    expect(items).toHaveLength(1);
    expect(items[0]!.title).toBe('真实页面会写 new Set');
    const relaxed = relaxJsLiteralToJson('{"a":new Set(["x","y"]),"b":!0,"c":undefined,"d":new Map()}');
    expect(JSON.parse(relaxed)).toEqual({ a: ['x', 'y'], b: true, c: null, d: {} });
  });
});

describe('五家平台都进热点池', () => {
  it('collect 会分别向五家平台取数，标签齐全', async () => {
    const db = makeDb('hot5');
    const service = new HotSourceService(new SettingsRepository(db));
    fetchHotListMock.mockImplementation(async (platform) =>
      Array.from({ length: 20 }, (_, i) => ({
        platform: platform as HotPlatformId,
        externalId: `${platform}:${i + 1}`,
        url: `https://example.com/${platform}/${i + 1}`,
        title: `第 ${i + 1} 条：国产大模型与芯片进展`,
        rank: i + 1,
      })),
    );

    await service.collect(emptyProfile(), { pageCount: 0, topicCount: 0, dwellMs: 0 });
    const called = new Set(fetchHotListMock.mock.calls.map(([platform]) => platform));
    expect(called).toEqual(new Set(['zhihu', 'weibo', 'bilibili', 'xiaohongshu', 'douyin']));
    expect(HOT_PLATFORM_LABELS.bilibili).toBe('B站');
    expect(HOT_PLATFORM_LABELS.xiaohongshu).toBe('小红书');
  });

  it('作品级热点把封面带进候选，抖音仍然只有话题词文案', async () => {
    const db = makeDb('hotcover');
    const service = new HotSourceService(new SettingsRepository(db));
    fetchHotListMock.mockImplementation(async (platform) => {
      if (platform === 'bilibili') {
        return Array.from({ length: 12 }, (_, i) => ({
          platform: 'bilibili' as const,
          externalId: `bilibili:BV${i}`,
          url: `https://www.bilibili.com/video/BV${i}`,
          title: `B站视频 ${i}：大模型部署`,
          rank: i + 1,
          coverUrl: `https://i0.hdslb.com/${i}.jpg`,
          author: `UP${i}`,
        }));
      }
      if (platform === 'douyin') {
        return Array.from({ length: 12 }, (_, i) => ({
          platform: 'douyin' as const,
          externalId: `douyin:${i}`,
          url: `https://www.douyin.com/search/topic${i}`,
          title: `抖音话题 ${i}：大模型`,
          rank: i + 1,
        }));
      }
      return [];
    });

    const result = await service.collect(emptyProfile(), { pageCount: 0, topicCount: 0, dwellMs: 0 });
    const bili = result.candidates.filter((item) => item.hotPlatform === 'bilibili');
    const douyin = result.candidates.filter((item) => item.hotPlatform === 'douyin');
    expect(bili.length).toBeGreaterThan(0);
    expect(bili[0]!.imageUrl).toBeTruthy();
    expect(bili[0]!.summary).toContain('UP');
    expect(douyin.length).toBeGreaterThan(0);
    expect(douyin[0]!.reasons[0]).toContain('点开后在站内自己挑');
    expect(douyin[0]!.imageUrl).toBeUndefined();
  });
});
