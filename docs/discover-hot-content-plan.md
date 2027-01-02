# 「为你发现」热点与本地采集开发方案

版本：v1　日期：2027-01-02　范围：`为你发现` 信息流的候选来源扩展

> ⚠️ **阅读前必看的状态校准（2027-01-02 晚补记）**：本文是方案提出时的设计稿，**落地进度与后文部分旧假设已被代码超越**。凡与当前代码冲突之处，一律以代码与以下文档为准：
> - **已落地**：Schema **v6** 与 13 张表（`database/db.ts`），`sourceType` 已扩为 `'rss' | 'search' | 'hot' | 'local'` 四值（`types/index.ts`），本地平台曝光 `pageExposures` 与题材亲和 `feedAffinities` 已建表，兴趣画像已有置信度字段与基线评测（见 `docs/ranking-changelog.md`）。
> - **热榜已超出第 1 节旧范围**：当前公开热榜/热点入口实现于 `collectors/hotFeed.ts` 与 `services/hotSourceService.ts`，`HotPlatformId` 覆盖 **知乎、微博、抖音（话题榜词级）、B站（热门与排行作品级）、小红书（发现页首屏）** 五个平台（详见 `docs/privacy.html` 第 4.3 节），不只是早期写的知乎/微博中段。
> - **数据源取舍原则修正**：下文旧文用「商店审核风险、平台投诉风险、单人维护成本」作为否决数据源的理由，这不符合用户明确的产品取舍原则——**判断一个数据源或功能该不该做，首要标准只有「对用户有没有价值」**；是否绕过登录态/Cookie、是否请求私有签名接口属于合规与实现边界约束（不做接口逆向、不携带用户登录态的原则仍然有效），不应拿“审核风险/维护成本”当否决用户需要的热榜内容的理由。
> - 候选池也不止三条输入：现有 RSS/Atom、确认后的公开搜索、自动发现源、五平台公开热点入口、本地平台曝光记录等多路输入，经 `analysis/feedComposition.ts`、`analysis/hotSelection.ts` 与 `analysis/rankingProfile.ts` 统一配比与打散（参数调节与基线纪律见 `docs/ranking-changelog.md`）。

## 1. 结论（原始方案稿结论，含已被后续实现更新的条目）

做三件事，不做一件事。

1. **做本地采集（P0）**：把用户真实浏览过的平台内容（抖音、小红书、知乎、B站、微博）在本地存成「曝光记录」，作为候选池的第四类输入。零接口逆向、零反爬、零额外网络请求。
2. **做知乎 / 微博热榜中段（P1）**：只取榜单第 9–50 位，按兴趣画像过滤，按题材家族打散，按画像置信度动态配比。
3. **做基于有效消费的反馈闭环（P1）**：点击不算兴趣，读完才算；用停留时长与滚动比例给题材加权/降权，7 天衰减。
4. **不做抖音 / 小红书接口逆向（P2 永久排除）**：签名算法随版本变化，单人维护成本高于收益，且属于「替平台做分发」，商店审核与平台投诉风险集中在这一处。

一句话：**"落后"的根因不是 RSS，而是缺少用户级输入。补这一层即可，不必去逆向两个每天都在改签名的平台。**

## 2. 现状与改造点

| 现状 | 文件 | 结论 |
|---|---|---|
| 候选池三条输入：`crawlFeed`（RSS/Atom）、`crawlWebSearch`（搜索引擎）、`discoverAndVerifyFeeds`（自动发现） | `services/discoveryService.ts`、`collectors/webCrawler.ts` | 全是站点级输入，缺用户级输入 |
| 平台探索已定义 5 个平台，且被判定为「无 feed 平台」排除 | `analysis/platformExploration.ts` | 平台识别、搜索 URL 已现成，可直接复用 |
| `sourceType` 只有 `'rss' \| 'search'`，透传至推荐、收藏、展示 | `analysis/discoveryScoring.ts`、`types/index.ts` | 需扩展为四值：`rss \| search \| hot \| local` |
| 兴趣画像有 `confidence`（按 uniqueUrlCount、dwell、显式元信息） | `analysis/interestProfile.ts` | 可直接聚合出全局画像置信度 |
| 停留时长已按 URL 累积（`totalDwellMs` / `dailyDwellMs`），入口为 `historyService.addDwellTime` | `types/index.ts`、`entrypoints/background.ts`、`utils/dwell.ts` | 有效消费判定不需要新埋点，直接读现成数据 |
| 访问事件来自 `chrome.history.onVisited` | `entrypoints/background.ts` | 本地采集的触发点接这里即可 |
| 无任何 content script，HTML 由 `webCrawler` 统一抓取解析 | `entrypoints/`、`collectors/webCrawler.ts` | 采集走「复用 crawler 抓 og 元信息」而不是新注入脚本，成本最低 |
| 备份导入把 `sourceType` 归一化为两值 | `backup/importValidator.ts:96` | 必须同步扩为四值，否则热点条目导入后被打回 `rss` |
| 信息流分批 12 条、滚动续载、单域名额度自适应 | `components/DiscoverySection.vue:58`、`resolvePerDomainCap` | 分批与配额机制现成，热点配额接在同一层 |

## 3. 数据模型（schema v6）

```ts
// types/index.ts
export type RecommendationSourceType = 'rss' | 'search' | 'hot' | 'local';

export interface RecommendationRecord {
  // ……原字段不变
  sourceType: RecommendationSourceType;
  hotPlatform?: 'zhihu' | 'weibo'; // 仅 hot
  hotRank?: number;               // 仅 hot，内部排序用，不上界面
  family?: string;                // 题材家族，反馈与打散用
}

/** 用户真实浏览过的内容（本地采集产物） */
export interface PageExposureRecord {
  id?: number;
  url: string;
  canonicalUrl: string;
  platform: PlatformExplorationId | 'other';
  title: string;
  summary: string;                // ≤120 字，只存首段
  imageUrl?: string;              // 只存地址，不落盘
  authorName?: string;
  visitCount: number;
  dwellMs: number;
  lastSeenAt: number;
  firstSeenAt: number;
  extraction: 'og' | 'title-only';
  status: 'ok' | 'login-wall' | 'empty';
}

/** 题材家族权重，反馈闭环产物 */
export interface FeedAffinityRecord {
  id?: number;
  family: string;
  weight: number;                 // 0.7–1.3，初始 1
  updatedAt: number;
  expiresAt?: number;             // 降权带 TTL，到期回 1
}
```

`database/db.ts`：

```ts
this.version(6).stores({
  recommendations: '++id, &externalId, publishedAt, score, sourceType',
  pageExposures: '++id, &canonicalUrl, platform, lastSeenAt, [platform+lastSeenAt]',
  feedAffinities: '++id, &family, updatedAt',
});
```

存量数据不受影响：老记录 `sourceType` 仍是 `rss/search`，新字段全部可选。

## 4. 模块一：本地采集（P0）

### 4.1 触发与去重

- 在 `entrypoints/background.ts` 的 `chrome.history.onVisited` 分支后挂一个轻量分发：URL 命中 `EXPLORATION_PLATFORMS` 的域名且带内容 ID 时，投递到采集队列。
- 队列串行执行，单次间隔 ≥1.5s，单日上限 300 条，超出丢弃（不做补偿）。
- 已成功的 `canonicalUrl` 30 天内不再抓；`login-wall` 状态 7 天内不重试；`empty` 24 小时内不重试。

### 4.2 提取方式

优先复用 `collectors/webCrawler.ts` 的受控抓取（已有 `assertSafePublicHttpUrl`、超时、UA、体积上限）：

- 读 `og:title`、`og:description`、`og:image`、`og:site_name`；
- 缺 `og:title` 时回退 `<title>`；
- 摘要截断 120 字，剔除「登录」「验证」「下载 APP」等登录墙特征串，命中则标记 `login-wall` 并落空记录。

**不做**：正文提取、视频地址解析、图片转存、Cookie 使用（不带登录态，避免账号风控关联）。

### 4.3 输出

写入 `pageExposures`，`dwellMs` / `visitCount` 在每次 `onVisited` 时按 canonical URL 增量更新，不等抓取完成。

## 5. 模块二：热点候选（P1，知乎 / 微博 / B站 / 小红书 / 抖音五家）

### 5.1 取数

新建 `collectors/hotFeed.ts`，每个平台逐级降级（细节与实测结论见第 17 节）：

| 平台 | 一级 | 二级 | 颗粒度 |
|---|---|---|---|
| 知乎 | `api.zhihu.com/topstory/hot-lists/total?limit=50` | 解析 `zhihu.com/hot` HTML | 榜单话题（带摘录与配图） |
| 微博 | `weibo.com/ajax/side/hotSearch` | 解析 `s.weibo.com/top/summary` | 榜单话题 |
| B站 | `x/web-interface/popular` | `x/web-interface/ranking/index?day=3` | **作品级**（封面 / UP主 / 简介） |
| 小红书 | `xiaohongshu.com/explore` 的 SSR `__INITIAL_STATE__.feed.feeds` | 无（失败即抛错） | **作品级首屏**（封面 / 博主） |
| 抖音 | `iesdouyin.com/web/api/v2/hotsearch/billboard/word/` | 无（站点是 JS 壳） | 话题词（点开是站内搜索） |

统一约束：

- 只读公开入口，不携带 Cookie，不处理签名参数，不翻页；
- 超时 8s，失败静默（不写任何界面错误）；
- 单平台连续 3 次失败 → 该平台停用 24h（复用现有 backoff 思路）；
- 结果快照存 `settings` 表（key `hotSnapshotV1:<platform>`），TTL 30 分钟，同时最多存一份；
- 条目只保留：标题（≤120 字）、链接、排名、平台 id、封面地址，以及平台自己给的极短摘要；
  **不存热度数值，不解析、不保存正文**。

### 5.2 选条目：`analysis/hotSelection.ts`

```ts
export interface HotCandidate {
  platform: 'zhihu' | 'weibo';
  externalId: string;
  url: string;
  title: string;
  rank: number;          // 榜单原始名次，仅内部用
  crawledAt: number;
  family: string;
}

/** 切掉榜单头部：头部对所有人完全一致，属于全员重复。 */
export function cutHotHead(items: HotCandidate[], headCut = 8): HotCandidate[];

/** 打题材家族标签，字典复用 DiscoverCategory + 平台题材词。 */
export function assignFamilies(items: HotCandidate[], dict: FamilyDictionary): HotCandidate[];

/** 取中段 + 家族打散 + 相关性过滤 + 配额。返回可直接进池的候选。 */
export function pickHotMidRange(
  items: HotCandidate[],
  profile: InterestProfile,
  options: { confidence: number; limit: number; blockedFamilies?: string[] },
): HotCandidate[];
```

规则：

- 名次 1–8 直接丢弃；从第 9 位起取到第 50 位；
- 同一家族先取一条（复用 `interleaveByCategory` 的打散逻辑）；
- 画像置信度 < 0.5 时，相关性阈值放宽（冷启动允许"看起来不相干但广谱"的条目进来）；≥ 0.5 时，相关性不达阈值的直接丢；
- 品类黑名单（娱乐、明星、情感、社会案件、养生伪科学）复用 `DISCOVERY_BLOCKED_TOPICS_KEY`，命中即丢。

### 5.3 配比：`analysis/profileConfidence.ts`

```ts
/** 画像置信度 0–1：由主题数、去重 URL 数、累计停留时长合成。 */
export function computeProfileConfidence(
  profile: InterestProfile,
  stats: { pageCount: number; topicCount: number; dwellMs: number },
): number;

/** 热点占比：冷启动高、画像成立后自动退到探索位，永不清零。 */
export function resolveHotShare(confidence: number): number;
// < 0.25 → 0.50；0.25–0.5 → 0.30；≥ 0.5 → 0.15（下限 0.10）
```

### 5.4 入池：`analysis/feedInterleave.ts`

```ts
export function interleaveFeed(
  main: ScoredCandidate[],   // rss + search + local
  hot: ScoredCandidate[],    // hot
  share: number,
  batchSize = 12,
): ScoredCandidate[];
```

- 每 12 条一批，热点条数 `round(batchSize * share)`，单平台每批 ≤1；
- 热点不与主池同批挤在开头，均匀插入；
- 热点若与主池近重复（复用 `isNearDuplicateTitle`），保留主池条目；
- 配额在**入池时**执行，不是在渲染时补丁 —— 界面层不做任何"最多显示几条热点"的逻辑。

## 6. 模块三：有效消费反馈（P1）

### 6.1 判定：`analysis/consumption.ts`

```ts
export type Consumption = 'deep' | 'shallow' | 'skip';

/** 点击不算兴趣，读完才算。 */
export function classifyConsumption(input: {
  opened: boolean;
  dwellMs: number;
  scrollRatio: number;       // 0–1，卡片打开后的阅读进度
  favorited?: boolean;
}): Consumption;
// deep：favorited 或 dwell ≥ 20s 或 scrollRatio ≥ 0.7
// shallow：opened 且 dwell < 5s 且 scrollRatio < 0.2
// skip：未打开

export function nextFamilyAffinity(prev: number, signal: Consumption, now: number): {
  weight: number;
  expiresAt?: number;
};
// deep → min(1.3, prev * 1.08)
// shallow → max(0.7, prev * 0.85)，expiresAt = now + 7d
// skip → 不变
```

### 6.2 接入

- 曝光：`DiscoverySection` 渲染时记录 `exposedAt`（本地，不发给任何外部）；
- 消费：卡片打开后计时，结合 `historyService` 已有 `dwellMs` 交叉校正；
- `familyAffinity` 作为 `scoreCandidates` 的乘子（0.7–1.3），不改变相关性的主权重，避免把排序变成纯热度驱动。

## 7. 接入点清单

| 层 | 改动 |
|---|---|
| 类型 | `types/index.ts`：`RecommendationSourceType`、`PageExposureRecord`、`FeedAffinityRecord`、`DiscoverDisplayItem.sourceType` |
| 数据库 | `database/db.ts` v6；新增 `database/exposureRepository.ts`、`database/affinityRepository.ts` |
| 采集 | 新增 `collectors/hotFeed.ts`、`services/exposureService.ts`；`entrypoints/background.ts` 挂采集分发 |
| 打分 | `analysis/discoveryScoring.ts`：`sourceType` 四值、`isLowQualityCandidate` 兼容 `local`（平台标题短，需放宽短标题阈值） |
| 选池 | `services/discoveryService.ts`：`bootstrap` 阶段先本地、再热点、最后通用兜底；`FEED_POOL_LIMIT` 内热点按 `resolveHotShare` 占比 |
| 展示 | `components/RecommendationCard.vue`：来源行显示平台名与题材，不显示"热"、不显示名次与热度值 |
| 文案 | `i18n/zh-CN.ts`、`i18n/en.ts`：新增来源标签，不新增任何统计口径文案 |
| 备份 | `backup/importValidator.ts:96` 扩为四值；导出格式版本 +1；旧版导入新备份时忽略未知字段不报错 |
| 权限 | `wxt.config.ts` 不加 `scripting`、不加平台静态 host（采集走已有 optional host 授权状态） |

## 8. 克制红线（界面与行为）

1. 不出现"热搜 / 热榜 / 全网热度 / 排名"字样，不做榜单页，不做"今日热点"专区。
2. 不显示热度数值、不显示名次。
3. 不给"热点占比 / 看多少条"之类的用户选项（延续 `feed-depth-scroll-not-choices`）。
4. 不新增开关键；实验能力由内部常量控制，不进设置页。
5. 热点失败静默，不占位、不报错、不影响主池。
6. 单平台单批 ≤1 条；热点总量永不超过池的 50%（冷启动上限）。

## 9. 里程碑与工作量

| 阶段 | 内容 | 工时 | 验收 |
|---|---|---|---|
| M1 | 类型 + schema v6 + 两个 repository + 迁移测试 | 1.0 d | 老库升级后历史记录与收藏完好；`tests/migration.test.ts` 通过 |
| M2 | 本地采集：`exposureService` + background 分发 + og 提取 + 去重/上限 | 1.5 d | 实访 5 个平台页 → 曝光入库，标题/封面/摘要可用；登录墙被标 `login-wall` 不重试 |
| M3 | 热点取数：`hotFeed` + 三级降级 + 快照缓存 + 停用策略 | 1.0 d | 知乎/微博各拉到 ≥20 条；断网与 4xx 场景全部静默 |
| M4 | 选择与配比纯函数：`cutHotHead` / `assignFamilies` / `pickHotMidRange` / `resolveHotShare` / `interleaveFeed` | 2.0 d | 单测覆盖：头部切除、同家族去重、配额 12 条切分、单平台 ≤1 |
| M5 | 反馈闭环：`classifyConsumption` / `nextFamilyAffinity` + 接入打分 | 1.0 d | 停留 30s 与 4s 两例分别产生加权与降权；7 天 TTL 生效 |
| M6 | 展示与埋点：卡片来源行、曝光/打开/读完打点（本地） | 1.0 d | 埋点字段齐全，可导出本地统计；界面无榜单痕迹 |
| M7 | 备份兼容、i18n、文档、隐私说明更新 | 0.5 d | 导入导出前后条数一致；隐私页新增"本地采集"说明 |

合计约 **8 人日**。

## 10. 验收指标与下线条件

先跑一周基线（只用 RSS/搜索），再开热点，对比同口径：

| 指标 | 计算方式 | 判定 |
|---|---|---|
| 有效阅读率 | `deep / 曝光` | 热点 ≥ 基线 80% → 保留 |
| 打开率 | `opened / 曝光` | 不作为独立决策依据（防标题党） |
| 发现页回访 | 次日打开发现页的用户占比 | 上升或持平才算有效 |

决策规则：

- 热点 deep 率 ≥ 基线 80%：保留当前配比；
- 50%–80%：`resolveHotShare` 各档下调 0.1；
- < 50%：整体关闭热点，只保留本地采集；
- 本地采集若 30 天内累计曝光 < 50 条（说明用户几乎不在这些平台），把 `'local'` 权重降到与 RSS 同级，不删功能。

## 11. 风险与回滚

| 风险 | 缓解 |
|---|---|
| 知乎/微博接口变更 | 三级降级 + 连续 3 次失败停用 24h + 全失败静默；热点永远不是首屏唯一来源 |
| 采集存储膨胀 | 单日 300 条上限；摘要 120 字；封面只存 URL；90 天未再访问的曝光记录归档删除 |
| 平台登录墙 | 不携带登录态，不解析正文，标记 `login-wall` 后 7 天不重试 |
| 审核关注点 | 不新增静态 host、不加 `scripting`、不缓存正文与视频地址；隐私页明确"仅在本地存储，不上传" |
| 排序滑向标题党 | 热点配额在入池层执行，界面层无调节入口；北极星是有效阅读而非打开率 |
| 与旧备份不兼容 | 导出格式版本 +1，导入按版本分支解析，未知字段忽略不报错 |

回滚：所有新增能力由 `discoveryService` 内部常量 `HOT_ENABLED`、`LOCAL_ENABLED` 控制，置 false 即回到当前行为，无数据迁移负担（新增表留空不影响旧路径）。

## 12. 明确不做

- 抖音、B站、小红书**作品级接口逆向**（`a_bogus`、`x-s/x-t`、`wbi` 签名）与签名维护。
  注：抖音**话题榜**（只有 `word/hot_value/label`）是公开接口，已接，见第 15 节；B站**热门／排行榜**与
  小红书**发现页首屏**是公开可读入口，已接，见第 17 节。这里排除的一律是签名逆向。
- 在用户标签页注入脚本抓取平台内容（本方案用无登录态 og 提取替代）；
- 视频地址解析、图片转存、正文全文缓存；
- 任何热度数值、榜单排名的对外展示；
- "热点"独立频道、独立开关、独立筛选器。

## 13. 实现状态（本轮已落地）

已完成并通过 `vue-tsc --noEmit` 与全量单测（35 个文件 / 216 个用例）：

| 模块 | 文件 | 说明 |
|---|---|---|
| 类型 | `types/index.ts` | `RecommendationSourceType` 四值、`HotPlatformId`、`PageExposureRecord`、`FeedAffinityRecord`，`RecommendationRecord` 增加 `hotPlatform/hotRank/family` |
| Schema v6 | `database/db.ts` | 新增 `pageExposures`、`feedAffinities`，`recommendations` 加 `sourceType` 索引，纯增量升级 |
| 仓储 | `database/exposureRepository.ts`、`database/affinityRepository.ts`、`database/discoveryRepository.ts` | 曝光按 canonical 去重、亲和度带 TTL、`getByExternalId`、热点 36h / 本地 14d 过期清理 |
| 纯函数 | `analysis/topicFamilies.ts`、`profileConfidence.ts`、`hotSelection.ts`、`feedInterleave.ts`、`consumption.ts` | 家族词典 + 屏蔽、置信度→占比、切头部/家族打散、配额掺入、有效消费与亲和度 |
| 取数 | `collectors/hotFeed.ts` | 知乎/微博公开榜，三级降级（接口 → 榜单页 → 抛错），不带 Cookie、不处理签名 |
| 服务 | `services/hotSourceService.ts`、`services/exposureService.ts` | 快照 30min 缓存、连续 3 次失败停用 24h；曝光串行限速 1.5s、日额 300、登录墙 7 天不重试 |
| 接入 | `services/discoveryService.ts`、`entrypoints/background.ts` | 刷新并入 hot/local 候选并按占比掺入；总览按「主池 + 热点分池」组装；访问事件触发采集；收藏/点赞=deep、点踩=shallow 写亲和度 |
| 兼容 | `backup/importValidator.ts` | 收藏 `sourceType` 四值归一化，旧备份导入不丢字段 |

本轮**刻意未做**：界面层曝光/打开/读完埋点，以及「读完」的精确滚动比例采集。这两项都需要真实浏览器里的点击与计时验证，盲写会引入假数据，留到 M6 单独一版；`classifyConsumption` 与 `nextFamilyAffinity` 已就绪并单测通过，接线即可用。

### 已知取舍

- 热榜快照跟随订阅源刷新节奏（默认 1 小时），源全部新鲜时会跳过整轮刷新，因此热榜最长可能滞后约 1 小时，仍在 36 小时时效窗内。
- 热点候选单域名额度为 6（五家平台各一域）；掺入按「一屏占比」换算：冷启动 12 条主池对 12 条热点，
  画像成立后 12 条主池对 3–4 条热点（0.25 配额）；五家同时有货时单平台每批 ≤1–2 条（`min(额度一半, 额度/平台数)`）。
- `local` 候选改按**真实停留**三档判定（2027-01-02，见下节）：读完的不再推，秒退的 7 天内不推，只留「没读完」的中间档。

## 15. 抖音话题榜与本地候选判定修正（2027-01-02 落地）

用户问「抖音、小红书的热点什么时候推给我」，查下来暴露两个真问题，已修：

| 问题 | 事实 | 处置 |
|---|---|---|
| 抖音被整条排除 | 作品级确实要签名（`hot/search/list/` 返回 200 空体），但**话题榜是公开 JSON**：`iesdouyin.com/web/api/v2/hotsearch/billboard/word/`，实测 200 / 50 条 / 字段 `word·hot_value·label` | 接入为 `douyin` 平台，链接指向站内搜索，卡片文案写明「点开后在站内自己挑」；热度值不进模型、不出界面 |
| 「20 秒判定」形同失效 | `pageExposures.dwellMs` 是 `onVisited` 时刻的快照（通常 0），之后只有重访才更新，于是「读完」永远判不出来 | 新增 `classifyReturningInterest`（finished ≥20s / skipped <5s / unfinished）；候选改用 `getRecentSince` 现取的停留，只收 unfinished |

顺带发现：**知乎通道已经死了**（API 401、`/hot` 403），实际只有微博一家在供货，本轮抖音补上第二家。
另把 `interleaveFeed` 的单平台上限改成 `min(额度一半, ceil(额度/平台数))`，三平台时单平台自动降到三分之一。

验证：`vue-tsc` 通过，39 文件 / 236 用例全绿，新增 `tests/douyinAndLocal.test.ts`；`npm run eval` 指标与基线一致（未动权重与阈值）。

### 已知取舍（本节）

- 抖音话题只是「词」，点开是搜索页：转化率必然低于可读卡片，定位是「话题钩子」而不是内容条目。
- `iesdouyin` 是 2021 年前后的老接口，随时可能下线；靠既有「连续 3 次失败停用 24h + 静默」兜底，不能当关键路径依赖。
- 待办（部分已结）：知乎已由 `api.zhihu.com` 复活、小红书发现页首屏已接，见第 17 节；
  仍未做的是「读完埋点 + 由打开率反推配额」。

## 16. 站内搜索的意图通道（2027-01-02 落地）

用户指出一件结构性事实：**越来越多人的搜索发生在平台站内**，而站内搜索不一定进浏览器历史，
于是「他想要什么」这件事就无从得知。分成两种情况处理：

| 情况 | 能否拿到 | 处置 |
|---|---|---|
| App 内搜索（抖音/小红书 App） | ❌ 系统边界：`chrome.history.onVisited` 只记录浏览器导航 | 只能靠用户主动粘贴分享链接；不承诺 |
| Web 站内搜索（`douyin.com/search/…` 等） | ✅ 在历史里，但此前**没被识别** | `analysis/canonical.ts` 的 `SEARCH_ENGINES` 补 5 个平台规则 |

解析的两个技术点：

- 抖音把关键词编进**路径段**（`/search/关键词`），参数里什么都没有 → 新增 `pathQueryPattern` 走捕获组；
  路径段允许单字（「猫」是真查询），参数仍是 ≥2 字。
- 平台规则必须先于「通用引擎」的兜底匹配，且要排除首页与内容页（`/video/{id}`、`/explore/{id}` 都不是搜索）。

**分工原则（重要）**：搜索词是「需求」不是「兴趣」。
它只进 `unresolvedQueries`（发现建议、平台探索词），不直接加权进 `termWeights`；
搜索词对兴趣的影响只走已有的「搜索 → 落地页」归因（`searchQueries` → 页面向量）。

**副作用**：搜索页从「内容」移出后 `pageCount` 略降，画像置信度可能小幅下移——
这是正确的方向（搜索页本来就不是读过的内容），但会让热点占比档位更晚跳到下一档。

**连带修正**：抖音热榜条目链接本身就是站内搜索，会被「搜索页不是内容」的过滤器整批扣掉，
所以在 `scoreCandidates` / `rerankStoredCandidates` 里对 `sourceType === 'hot'` 放行，其余来源不变。


## 14. 算法基座（2027-01-02 落地）

推荐是这个产品的灵魂，所以先把「能改、能测、能回滚」的底座搭好，再谈调优。这一轮只做基座，不追求指标更好看。

| 基座部件 | 位置 | 作用 |
|---|---|---|
| 参数单一来源 | `analysis/rankingProfile.ts` | 打分权重、相关性门槛、MMR lambda、站点配额、探索配比、热点时效、消费判定全部集中；业务代码只引用不写字面量 |
| 统一组装管线 | `analysis/feedComposition.ts` | 重排 → 过滤 → 主池/热点分池 → 精选 → 掺入 → 按站点轮转，抽成纯函数；`getOverview` 与评测脚本跑同一条路径 |
| 评测基线 | `tests/rankingBaseline.test.ts` + `tests/fixtures/ranking-baseline.json` | 固定种子生成三套场景（冷启动 / 画像成立 / 题材降权），八项指标可比较；`npm run eval` 即可回归 |
| 变更记录 | `docs/ranking-changelog.md` | 每次调参记「改了什么、为什么、指标怎么变」，并列出不该破的红线 |

改参数的固定流程：改 `rankingProfile` → `npm run eval` → 指标变化符合预期 → `$env:UPDATE_RANKING_BASELINE=1; npm run eval` 落基线 → 在 changelog 补一条。

顺带修掉一个真 bug：`resolveHotBudget` 把「一屏热点占比」当成「一批主池的比例」来算，冷启动承诺的五成实际只兑出三分之一；现已按 `share / (1 - share)` 换算，并改为按平台轮流取，避免两个平台时单平台占大半屏。

## 17. 热点供给补齐到五家（2027-01-02 落地）

用户的判断很直接：抖音、小红书、B站能做成这么大的站点，说明它们的内容符合大多数人的口味，
「用户其实不知道自己想看什么，喂给他反而是他想看的」——所以先把供给接满，而不是先替他决定要不要热点。

**四个改动，全部在取数层，不动排序权重（除下面第 5 条的配额）：**

| 平台 | 之前 | 现在 | 依据 |
|---|---|---|---|
| 知乎 | 401 / 403，实际已死 | `api.zhihu.com/topstory/hot-lists/total` 200 / 30 条 | 同一接口换主机名就活了，结构不变 |
| B站 | 未接 | `popular`（20 条）一级 + `ranking/index?day=3` 二级 | 公开 JSON，`code=0`，作品级带封面与 UP主 |
| 小红书 | 明确排除 | 发现页首屏 SSR `feed.feeds`（33 条） | 公开 SSR、无登录态可读；只取首屏、不翻页 |
| 抖音 | 话题词 | 不变 | 作品级要签名（实测空体） |

**两个技术坑（都已修）**：

1. 知乎问题 id 是 19 位数字，`JSON.parse` 后丢精度（`…614875` → `…614800`），拼出来的链接指向不存在的问题。
   改为优先从 `target.url` 抠字符串 id。
2. 小红书标题混着 `[捂脸R]` 表情占位与结尾话题标签，直接当标题很脏；`cleanXiaohongshuTitle` 清两类噪声。
   笔记链接现在要求带 `xsec_token`，解析时保留，缺 token 才退回裸详情页。

**配额**：`explore.shares.stable` 0.15 → 0.25（本轮唯一被动到的排序旋钮，指标变化见 changelog）。

**合规口径（写进隐私页 4.3）**：五家都只读公开入口、不带 Cookie、不处理签名、不翻页、不存正文与图片二进制；
小红书封面只存图片地址，由用户浏览器自行加载；任何一家失败都静默，不影响信息流主体。

**仍未做**：`hot.headCut = 8` 还在整批切掉榜单前 8 名（最热的那几条），与本节口径直接冲突；
解禁需要新的头部配额逻辑，且要避免退回「全员同一份清单」，下一轮单独做。

## 18. 五家取数的实机验证（2027-01-02）

§17 上线前必须先用真实响应验一遍"解析器写得对不对"，而不是等用户打开发现页才发现空池。做法是临时跑一个
联网用例（`fetchHotList` × 5 家，跑完即删，不进提交），再按失败项单独取证。

| 平台 | 实机结果 | 判定 |
|---|---|---|
| 知乎 | 12 条，标题／摘录正常 | 可用（另一批响应不带 `children[].thumbnail`，封面为空属正常变体，不影响展示） |
| B站 | 12 条，封面与 UP 主齐全 | 可用 |
| 抖音 | 12 条话题词 | 可用（作品级仍不承诺） |
| 小红书 | Node 里返回 38 KB 的未登录变体，`feed.feeds` 为空；浏览器 UA 下返回 183 KB、29 条 | 可用，但依赖浏览器 UA——扩展里请求本身就带浏览器 UA，Node 环境验不出真实效果 |
| 微博 | `ajax/side/hotSearch` 403 `{"error":"Forbidden"}`；`s.weibo.com/top/summary` 与 `m.weibo.cn` 都返回「Sina Visitor System」访客验证页 | **无登录态不可用**，代码保留、失败走冷却，不占其他四家的配额 |

**验证中修掉的真 bug（会让小红书整条通道永远返回空）**：页面把 JS 字面量直接写进 `__INITIAL_STATE__`
（`new Set([])`、`:!1`、`undefined`），`JSON.parse` 当场抛错，而 `safeJson` 把异常吞成 `null`，
最终只报一句"返回格式异常"。现在 `relaxJsLiteralToJson` 先把这些字面量换成等价 JSON（`Set` 留数组、
`Map` 占位空对象），并在状态脚本解析失败时给出独立错误信息，便于下次定位。
微博那条同理：识别到访客验证页就直接报「要求访客验证」，而不是让正则空转后报"解析为空"。

**结论**：真实可用的热点供给是四家（知乎／B站／抖音／小红书），微博待替代入口。
四家都失败时信息流退回纯本地与关注内容，不会出现空屏——这条已由 `hotSourceService` 的单平台冷却保证。