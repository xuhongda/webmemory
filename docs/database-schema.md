# WebMemory 数据库结构说明

WebMemory 使用 **Dexie.js 4.4** 管理浏览器本地 **IndexedDB**，数据库名固定为 `WebMemoryDB`，当前数据库 Schema 版本为 **6**。定义入口为 `database/db.ts`。

所有界面与业务代码都通过 `services/` 服务层和 `database/` 仓储层访问数据库，页面组件不直接调用 Dexie 表方法。

## 1. 数据表概览

| 表名 | 主键 | 业务用途 |
| --- | --- | --- |
| `history` | `id`（自增） | 已按 URL 去重合并的网页浏览记录（含停留时长估算字段） |
| `settings` | `id`（自增） | 以键值对保存扩展设置、洞察反馈、屏蔽列表与导入暂存元数据 |
| `topics` | `id`（自增） | 主题聚类结果与用户自定义元数据（标题、研究目标、状态、热度） |
| `topicPages` | `id`（自增） | 主题下的规范化页面明细、价值评分与证据 |
| `digests` | `id`（自增） | 每日简报摘要与指标快照（兼作洞察缓存，清空后可按历史重建） |
| `feeds` | `id`（自增） | 外部 RSS/Atom 订阅源（自动发现或用户手动添加）及其抓取状态 |
| `recommendations` | `id`（自增） | 外部抓取候选内容的本地兴趣评分、理由与反馈缓存 |
| `trackedPages` | `id`（自增） | 用户特别关注并订阅更新的网页（检查间隔、哈希基准、下次检查时间） |
| `pageUpdates` | `id`（自增） | 跟踪页面检测到正文变化时记录的差异摘要、重要级别、快照引用与已读状态 |
| `favorites` | `id`（自增） | 用户收藏的外部推荐内容（与推荐缓存解耦，清缓存不丢失） |
| `pageSnapshots` | `id`（自增） | 跟踪页面的清洗正文快照，用于新旧内容对比（每个页面保留最近 4 份） |
| `pageExposures` | `id`（自增） | 用户真实打开过的平台内容（抖音/小红书/知乎/B站/微博）的标题、一句摘要与封面地址，按 `canonicalUrl` 唯一 |
| `feedAffinities` | `id`（自增） | 题材家族亲和度权重（0.7–1.3），来自收藏/点赞/点踩等有效消费反馈，降权带 TTL |

`topics`、`topicPages`、`digests` 为历史洞察派生表，可随时由 `history` 重新聚类生成；用户对主题的自定义标题、目标与状态会在重建时按主题 key / 质心相似度保留。`recommendations` 属于可重新抓取生成的候选缓存（清空浏览历史或“导入替换”时会清空）；`favorites`、`feeds`、`trackedPages`、`pageUpdates` 与 `pageSnapshots` 代表用户的主动收藏与订阅，清空浏览历史时**保留**。

## 2. `history`（HistoryRecords）

TypeScript 类型：`HistoryRecord`（见 `types/index.ts`）。

| 字段 | 类型 | 是否可选 | 说明 |
| --- | --- | --- | --- |
| `id` | `number` | 新建时可省略，落库后必有 | Dexie 自增主键，用于分页游标和单条/批量删除 |
| `url` | `string` | 必填 | 完整网页 URL，带唯一索引 `&url`，限制在合法的 `http:` / `https:` URL |
| `title` | `string` | 必填 | 网页标题，压缩连续空白，最长 2000 字符；尚未生成标题时回退为 URL，后续对账补齐 |
| `domain` | `string` | 必填 | 从 URL 解析出的主机名，统一转小写并去掉末尾点号 |
| `firstVisitTime` | `number` | 必填 | 已知最早访问时间（Unix 毫秒时间戳）；合并时取最小值 |
| `lastVisitTime` | `number` | 必填 | 最近访问时间（Unix 毫秒时间戳）；合并时取最大值，列表默认按它倒序 |
| `visitCount` | `number` | 必填 | 正整数访问次数；与浏览器计数合并时取较大值，避免重复累加导致虚高 |
| `totalDwellMs` | `number` | 可选 | 前台有效停留时长估算累计值（毫秒），合并时取较大值 |
| `dailyDwellMs` | `Record<string, number>` | 可选 | 按本地自然日保存的停留毫秒数，键为 `YYYY-MM-DD`；同一 URL 重复导入时按日期取较大值，URL 规范化后的不同访问行按日求和 |
| `activeDays` | `number` | 可选 | 有停留记录的自然日数量（正整数），合并时取较大值 |
| `lastDwellDay` | `string` | 可选 | 最近一次计入停留时长的本地日期键 `YYYY-MM-DD`，合并时取较晚日期 |
| `createdAt` | `number` | 必填 | 该记录首次写入 WebMemory 的时间（Unix 毫秒时间戳） |
| `updatedAt` | `number` | 必填 | 最近一次合并或更新该记录的时间（Unix 毫秒时间戳） |

### 索引

Schema v3 沿用了 v2 的 `history` 定义（未新增索引）：

```text
++id, &url, domain, lastVisitTime, firstVisitTime, visitCount, [domain+lastVisitTime]
```

| 索引表达式 | 类型 | 作用 |
| --- | --- | --- |
| `++id` | 自增主键 | 主键游标顺序分批遍历，避免一次性将全库加载进内存 |
| `&url` | 唯一普通索引 | 以 `where('url').equals(url)` 精确点查是否存在，确保同一 URL 只有一行 |
| `domain` | 普通索引 | 提取全部域名筛选下拉列表、统计域名覆盖与高频域名 |
| `lastVisitTime` | 普通索引 | 历史页按最近访问时间倒序、按时间范围过滤和分页 |
| `firstVisitTime` | 普通索引 | 首次访问时间索引与后续扩展支持 |
| `visitCount` | 普通索引 | 按访问次数排序 |
| `[domain+lastVisitTime]` | 复合索引 | 按域名加时间维度的高效联合查询 |

### 去重与性能实现

- 批量写入先按 `url` 在内存 Map 中去重，再按每块最多 **1000 条**切分处理。
- 查询已存在记录时使用唯一 `url` 索引的精确点查（而不是 `anyOf(1000 个 URL)` 游标扫描），在实测中将 12,000 条记录的重复合并阶段从数十秒降低到约 1 秒内。
- 历史列表分页默认每页 50 条（上限 500 条），单页 20/50/100/200 条可选。
- 遍历导出与构建 MiniSearch 索引时按主键 `id` 游标每批读取 1000～2000 条，避免长时间无响应。
- 停留时长通过 `addDwellTime(url, deltaMs, at)` 写入：仅接受 `>= 1000ms` 的增量并限制单次上限 120 秒，按本地日期键（`utils/date.ts` 的 `getLocalDayKey`）更新 `dailyDwellMs`、`lastDwellDay` 与 `activeDays`，不修改 `visitCount` 与访问时间。今日统计优先汇总 `dailyDwellMs`；缺少每日明细的旧记录仅在最后访问日使用累计值作为旧版近似口径。
- 删除记录（`deleteByIds`）与合并导入（`importAtomic`）会同时清空 `digests` 缓存，确保下次读取洞察时重新聚类。

## 3. `settings`（Settings）

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `id` | `number`（可选输入，自增落库） | 自增主键 |
| `key` | `string` | 设置键名，唯一索引 `&key` |
| `value` | `unknown`（泛型） | 设置值，支持布尔值、数字、字符串、数组或普通对象（需可被 IndexedDB 结构化克隆） |

索引定义：`++id, &key`。

内置应用设置键与默认值（`AppSettings`）：

| `key` | `value` 类型 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `excludedDomains` | `string[]` | `[]` | 排除域名规则列表（小写，无重复；规则同时匹配其子域名） |
| `initialImportCompleted` | `boolean` | `false` | 首次自动历史导入是否完成 |
| `lastSyncTime` | `number` | `0` | 上次自动/手动增量同步完成时间戳 |
| `insightUrlFeedback` | `Record<string, 'up' \| 'down'>` | `{}` | 页面对“有用 / 减少推荐”的反馈映射（同时写入原 URL 与规范化 URL） |
| `dismissedInsightTopicKeys` | `string[]` | `[]` | 用户屏蔽推荐的主题 key 列表 |
| `insightTopicMetaBackup` | `Record<string, InsightTopicBackupMeta>` | `{}` | 导入备份时暂存的主题元数据，下次重建聚类匹配后消费并清空 |
| `insightsLastAutoRebuildAt` | `number` | `0` | 上次后台自动重建洞察的时间戳（默认 15 分钟节流） |
| `discoveryEnabled` | `boolean` | `false` | 是否启用智能推荐与外部内容自动抓取（开启需用户授权可选主机权限） |
| `discoveryAutoRefreshEnabled` | `boolean` | `true` | 是否允许自动发现订阅源与后台定时刷新（开启需可选主机权限；关闭后保留手动刷新与关注检查） |
| `updateNotificationsEnabled` | `boolean` | `true` | 是否对重要页面更新发送系统通知（关闭后仍记录更新，只是不弹通知） |
| `discoverViewMode` | `'card' \| 'list'` | `'card'` | 「发现」列表卡片/列表视图偏好 |
| `discoverySearchEngine` | `'baidu' \| 'bing' \| 'duckduckgo'` | 中文系统为 `baidu`，其他系统为 `duckduckgo` | 确认面板默认公开搜索来源；旧版 DuckDuckGo 默认值仅在中文系统一次性迁移 |
| `discoverySearchEngineRegionMigratedV1` | `boolean` | `false` | 搜索引擎按地区迁移是否已完成 |
| `followingDefaultInterval` | `number` | `360` | 新添加普通网页的默认检查间隔（分钟，限制 5–10080） |
| `discoveryBlockedTopicKeys` | `string[]` | `[]` | 「减少推荐」的主题 key 列表（最多 50 项，单项最长 120 字符） |
| `discoveryCustomInterests` | `string[]` | `[]` | 用户补充的自定义兴趣关键词（最多 20 项，单项最长 40 字符） |
| `discoveryLastAutoRefreshAt` | `number` | `0` | 上次后台自动轮询 RSS 的时间戳（默认 45 分钟节流） |
| `discoveryTriedDomains` | `Record<string, number>` | `{}` | 自动发现订阅源时最近尝试过的域名/内置源地址与时间戳（站点域名 24 小时内不重复探测，内置源失败 10 分钟后可重试） |

数据库升级时还会写入一条 `key = "schemaUpgradedAt"`、`value` 为时间戳的记录，用于记录 v1 升级到 v2 的时间。

### 派生表字段摘要

- `topics`：`id`、`key`（唯一）、`title`、`isCustomTitle`、`keywords[]`、`centroid`（词项权重向量）、`status`（`active | paused | archived`）、`goalNote`、`firstActiveAt`、`lastActiveAt`、`pageCount`、`uniqueUrlCount`、`totalDwellMs`、`unresolvedSearches`、`heatScore`、`topQueries[]`、`createdAt`、`updatedAt`。索引：`++id, &key, lastActiveAt, heatScore, status`。
- `topicPages`：`id`、`topicId`、`url`、`canonicalUrl`（唯一）、`title`、`domain`、`similarity`、`valueScore`、`valueReasons[]`、`dwellMs`、`visitCount`、`lastVisitTime`、`searchQueries[]`、`isKeyPage`、`isSearchPage`、`updatedAt`。索引：`++id, &canonicalUrl, topicId, [topicId+valueScore]`。
- `digests`：`id`、`type`（`daily | weekly`）、`periodKey`（本地日期 `YYYY-MM-DD`）、`summary`、`insightJson`（指标 JSON）、`createdAt`。索引：`++id, &[type+periodKey], createdAt`。

### v4 新增表字段与索引摘要

- `feeds`：`id`、`url`（订阅源地址，唯一索引）、`siteUrl`、`title`、`domain`、`sourceType`（`auto | custom`）、`enabled`、`topicKey?`、`lastFetchedAt`、`lastStatus`（`ok | error | never`）、`lastError?`、`itemCount`、`intervalMinutes?`、`lastNewItemAt?`、`scheduleMode?`（`auto | manual`）、`effectiveIntervalMinutes?`、`failureCount?`、`unchangedCheckCount?`、`recentChangeCount?`、`recentWindowStartAt?`、`createdAt`、`updatedAt`。索引：`++id, &url, domain, enabled`。
- `recommendations`：`id`、`externalId`（由规范化 URL 哈希生成，唯一索引）、`url`、`title`、`summary`、`sourceTitle`、`sourceDomain`、`publishedAt`、`sourceType`（`rss | search`）、`score`（0–100）、`relevance?`（0–100，纯相关性排序用）、`reasons[]`（自然语言推荐理由）、`matchedTopicTitle?`、`topicKey?`、`discoveredAt?`、`fetchedAt`、`feedback?`（`up | down`）。表上限 300 条、超过 21 天的普通项自动清理。刷新合并时保留已有 `discoveredAt` / `feedback` / `id`。索引：`++id, &externalId, publishedAt, score`。
- `trackedPages`：`id`、`url`（规范化 URL，唯一索引）、`title`、`domain`、`intervalMinutes`、`enabled`、`lastCheckedAt`、`nextCheckAt`（到期查询索引）、`lastContentHash`（正文 SHA-256）、`lastContentText`（截断至 30,000 字符的清洗正文，用于下次差异摘要）、`lastStatus`（`never | ok | error`）、`lastError?`、`lastChangeAt?`、`changeCount`、`scheduleMode?`（`auto | manual`）、`effectiveIntervalMinutes?`、`failureCount?`、`unchangedCheckCount?`、`recentChangeCount?`、`recentWindowStartAt?`、`createdAt`、`updatedAt`；可选 `httpEtag?`、`httpLastModified?` 保存上次响应的 HTTP 条件请求校验器（仅增量字段，不新增索引，Schema 版本保持 v5）。自动调度在最近 24 小时出现至少 3 次实质更新时缩短间隔，连续稳定后逐步拉长；失败按 5、10、20、40、60/120 分钟指数退避。检查时携带 `If-None-Match` / `If-Modified-Since`，收到 304 只刷新 `lastCheckedAt` / `nextCheckAt` / `lastStatus` 与校验器，不下载正文、不写入新快照。索引：`++id, &url, nextCheckAt, enabled`。
- `pageUpdates`：`id`、`trackedPageId`、`url`、`title`、`summary`（新增/移除内容摘要）、`changedAt`、`read`、`important?`（是否重要更新，缺省视为重要兼容旧记录）、`beforeSnapshotId?`、`afterSnapshotId?`。每个跟踪页面最多保留最近 20 条更新记录；动态时间/浏览量等噪声变化不生成更新，轻微变化生成一般更新且不弹系统通知。索引：`++id, trackedPageId, changedAt, read`。

### v5 新增表字段与索引摘要

- `favorites`：`id`、`externalId`（与推荐缓存相同的规范化 URL 哈希，唯一索引）、`url`、`title`、`summary`、`sourceTitle`、`sourceDomain`、`publishedAt`、`sourceType`（`rss | search`）、`matchedTopicTitle?`、`savedAt`。索引：`++id, &externalId, savedAt`。收藏按 `externalId` 幂等 upsert/移除；导入备份单次最多接收 5,000 条。
- `pageSnapshots`：`id`、`trackedPageId`、`url`、`title`、`contentHash`、`text`（清洗正文，最长 30,000 字符）、`capturedAt`。索引：`++id, trackedPageId, capturedAt`。新增关注页面成功抓取正文时写入基准快照；每次检测到有意义变化时在同一事务内写入新快照、更新 `pageUpdates` 的 `beforeSnapshotId` / `afterSnapshotId` 并裁剪为最近 4 份；删除跟踪页面时级联删除其 `pageUpdates` 与 `pageSnapshots`（按普通索引 `trackedPageId` 查询）。

`chrome.storage.local` 只用于记录后台采集异常信息（如 `lastCollectorError`、`lastCollectorErrorAt`），`chrome.storage.session` 用于跨 Service Worker 休眠保存停留时长分段与通知点击对应的 URL，主数据与应用设置统一放在 IndexedDB。

## 4. 版本历史与升级机制

### Schema v1

初版索引：

```ts
history: '++id, &url, domain, lastVisitTime'
settings: '++id, &key'
```

### Schema v2

- 新增 `firstVisitTime`、`visitCount` 索引和 `[domain+lastVisitTime]` 复合索引。
- `upgrade` 回调只写入升级时间标记，不修改已有 `history` 行，因此升级过程安全且保留全部历史数据。

### Schema v3

- 新增 `topics`、`topicPages`、`digests` 三张派生表；不修改 `history` 与 `settings` 的索引/数据结构，升级为纯增量建表，已有历史记录完整保留。
- `history` 记录新增可选字段 `totalDwellMs`、`activeDays`、`lastDwellDay`；旧记录缺省时按 0 / 1 活跃日处理。
### Schema v4

- 纯增量新增 `feeds`、`recommendations`、`trackedPages`、`pageUpdates` 四张表；不修改 `history`、`settings` 及 v3 派生表的索引定义，从 v1/v2/v3 升级均完整保留原有数据。

### Schema v5

- 纯增量新增 `favorites`、`pageSnapshots` 两张表；不修改 `history`、`settings` 及 v1–v4 已有表的索引定义，从任意旧版本升级均完整保留已有数据。
- 旧记录无需迁移：`pageUpdates.important`、`beforeSnapshotId`、`afterSnapshotId` 均为可选项，缺失时界面按“重要更新 / 无快照”兼容展示；`recommendations.relevance`、`discoveredAt` 同样兼容缺失。
- `history.dailyDwellMs` 是无需索引的可选对象字段，因此不提升 Dexie schema 版本；旧记录缺少该字段时使用累计停留近似口径或显示暂无精确数据。

### Schema v6（当前）

- 纯增量新增 `pageExposures`、`feedAffinities` 两张表，只为 `recommendations` 增加 `sourceType` 索引（便于按来源类型统计与清理）；不修改 `history`、`settings` 及 v3–v5 已有表的索引定义，从任意旧版本升级均完整保留已有数据。
- `recommendations.sourceType` 从 `rss | search` 扩为 `rss | search | hot | local`，并新增可选字段 `hotPlatform`、`hotRank`、`family`。旧记录保持原值，界面按 `rss` 兼容。
- `pageExposures` 只保存标题、≤120 字摘要、封面 URL 与停留时长，不保存正文、不保存图片本体、不携带登录态；超过 90 天未再访问的记录在采集时清理。
- `feedAffinities` 的降权项带 `expiresAt`，读取时过期即回中性（1.0），不需要后台定时任务清理。
- 备份范围说明：这两张 v6 表属于本机行为画像输入，当前备份导出（JSON / ZIP）**不包含** `pageExposures` 与 `feedAffinities`；ZIP 的 `database-info.json` 仍只统计 v5 之前的 11 项表计数（详见 `docs/backup-format.md`）。

### 后续 Schema 变更规则

1. 在 `WebMemoryDatabase` 构造器中新增 `this.version(N).stores({...}).upgrade(...)`，不要修改 v1～v6 的定义，以保证旧用户可平滑升级（v5、v6 均为纯增量建表，因此未改写更早版本的定义）。
2. 递增 `DATABASE_SCHEMA_VERSION` 为 `N`。
3. 如需导出格式同步变更，评估是否递增 `formatVersion`；仅数据库索引升级通常保持 `formatVersion: 1` 并把新的 `schemaVersion` 写入导出元数据。
4. 导入旧版备份时，`schemaVersion <= 当前 DATABASE_SCHEMA_VERSION` 均允许导入，因为 IndexedDB 记录结构由 `normalizeHistoryInput` 标准化后写入。

## 5. 原子事务与删除语义

- `upsertBatch`、`addDwellTime`、`deleteByIds`、`importAtomic`、`replaceSnapshot` 与设置批量更新都在 `db.transaction('rw', ...)` 中执行。
- “清空后恢复”在同一事务内先 `clear()`，再分块写入备份记录。任何一块写入失败（例如配额不足）会抛出并中止整个事务，清空和已写入的分块一起回滚，原数据库保持不变。
- “清除全部历史记录”和“导入替换”会同时清理 `history` 与 `topics` / `topicPages` / `digests` / `recommendations` 派生/推荐缓存表；`settings` 表中的用户设置以及 `favorites` / `feeds` / `trackedPages` / `pageUpdates` / `pageSnapshots` 收藏与订阅数据保留。
- 删除跟踪页面（`deleteTrackedPage`）在单个事务中级联删除其 `pageUpdates` 与 `pageSnapshots`；合并导入发现与关注数据（`mergeDiscoverBackup`）只按 `externalId` / `url` 做幂等补齐与更新，不删除当前已有收藏、订阅源或关注页面。
- 同一跟踪页面的并发检查由 `TrackingService` 进程内 `inFlight` Map 去重（同一上下文内只抓取一次并只生成一条更新）；该锁不跨页面上下文，多标签页同时手动检查同一页面仍由数据库更新顺序兜底。
- 单条/批量删除只删除 `history` 行并清空 `digests` 缓存，不重写 `topics`，下次读取洞察时根据剩余历史重新聚类。
- 合并导入在事务末尾清空 `digests` 缓存，使旧缓存不会遮蔽新合并的历史数据。
- 主题元数据（自定义标题、目标、状态）在聚类重建时按主题 key 精确匹配或质心余弦相似度 `>= 0.6` 匹配保留；本地已有自定义优先于导入备份中的元数据。
