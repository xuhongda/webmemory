# WebMemory 2.0 第一阶段：代码审查报告

> 审查时间：2027-01-01
> 基线状态：`npm run compile` 通过；`vitest run` 16 个测试文件 / 84 项测试全部通过；工作区已存在未提交的「为你发现 / 关注 / 页面跟踪」功能代码，本次升级在其上渐进改进，不丢弃、不回滚。

## 1. 当前架构报告

- **技术栈**：WXT 0.21 + Vue 3.5 + TypeScript 6 + Vite + Tailwind CSS 4 + Dexie 4（IndexedDB）+ MiniSearch 7 + ZIP.js + lucide-vue-next。纯本地运行，无外部大模型、无遥测。
- **Manifest 与权限**（`wxt.config.ts`）：
  - 固定权限：`history`、`tabs`、`idle`、`storage`、`alarms`、`downloads`、`notifications`。
  - 可选主机权限：`optional_host_permissions: ['http://*/*', 'https://*/*']`，仅用于「发现 / 关注」的公开 RSS 抓取、正文快照与公开搜索，由用户点击授权触发（`chrome.permissions.request`）。
  - 未申请常驻 `all_urls`，本次升级不新增任何权限。
- **入口与路由**：
  - 后台：`entrypoints/background.ts`（MV3 Service Worker），负责初始/增量历史采集、前台停留时长心跳、每分钟同步 alarm、每 15 分钟发现/跟踪 alarm。所有异步任务通过链式 Promise 与队列容错，适配 SW 休眠重启（`chrome.storage.session` 保存分段计时状态）。
  - 管理页：`entrypoints/manager/` 单页应用，Hash 路由（`app/router.ts`）共 6 个页面：Dashboard、History、Discover、Search、Backup、Settings。
- **数据库与存储**（`database/db.ts`，Dexie schema version 5）：
  - 原始表：`history`（URL 唯一合并，`++id, &url, domain, lastVisitTime, ...`）、`settings`（KV 配置与反馈映射）。
  - 派生表（可删可重建）：`topics`、`topicPages`、`digests`、`recommendations`、`feeds`、`trackedPages`、`pageUpdates`、`favorites`、`pageSnapshots`。
  - 本次升级**不新增数据表、不修改表索引、不升级 schema version**，因此无需数据库迁移，零数据破坏风险。
- **备份机制**（`backup/`、`services/exportService.ts`、`services/importService.ts`）：
  - JSON 与 ZIP（`manifest.json` + `data.json` + `database-info.json`）备份，含 schemaVersion 校验、SHA-256 校验、合并/替换导入预检。
  - 当前备份涵盖 `insights` 元数据与 `discover`（favorites / feeds / trackedPages）；推荐缓存 `recommendations` 属可重建派生数据，不进备份是合理设计。
- **Service Worker 与推荐链路**：
  - 后台每 15 分钟 alarm 调用 `trackingService.checkDuePages(5)` 与 `discoveryService.runScheduledRefresh()`。
  - 发现源来自 `discoverAutoFeeds`（按兴趣域名猜测 RSS，并跳过已知无 RSS 的常访平台）、用户手动添加的订阅源、用户勾选检索词后的公开网页搜索（百度 / 必应 / DuckDuckGo HTML，中文系统默认百度），以及 `getOverview()` 基于本地历史生成的「常访平台探索」卡片（不新增数据表，点击站内搜索或按需公开搜索补充）。

## 2. 现有算法清单

| 模块 | 算法 | 输入 | 输出 |
| --- | --- | --- | --- |
| `analysis/canonical.ts` | URL 规范化（去 utm/fbclid 等跟踪参数、锚点、移动端域名归一）、搜索引擎 URL 识别与检索词提取 | URL | canonicalUrl、搜索意图词 |
| `analysis/textFeatures.ts` | 本地分词（`Intl.Segmenter` + 中文二字组补充 + 停用词表）+ TF/Log 加权 + L2 归一化稀疏向量 + 余弦相似度 | 标题、域名、检索词 | 稀疏词项向量 `Record<string, number>` |
| `analysis/valueScore.ts` | 页面价值评分（停留时长、访问次数、回访天数） | 页面行为 | 0–100 价值分与理由 |
| `analysis/clustering.ts` | 余弦相似度贪心主题聚类 + IDF 关键词加权 + 主题质心 / 热度 / 未解决检索统计 + 今日停留时长估算 | 180 天窗口历史（≤3 万条） | `TopicAggregate[]` 与 `DigestMetrics` |
| `analysis/recommendations.ts` | 规则型线索卡片：继续上次（resume）、未完成检索（unresolved）、遗忘拾遗（review）、重合收敛（noise） | 主题聚合与反馈 | 4 类洞察卡（含数值评分） |
| `analysis/digest.ts` | 模板化文字简报 | 指标、主题、洞察卡 | 纯文本摘要 |
| `analysis/interestProfile.ts` | 主题质心 + 目标备注 + 自定义兴趣 + 正负反馈信号合成兴趣画像，产生全局词权重、主题向量、负权重、未解决查询、偏好域名 | 主题包、URL 反馈、推荐投票、偏好 | `InterestProfile`（目前无置信度与证据说明字段） |
| `analysis/platformExploration.ts` | 本地识别常访无 RSS 平台（小红书 / 抖音 / 哔哩哔哩 / 知乎 / 微博）与兴趣关键词，生成站内搜索入口及 `site:` 公开搜索补充 | 近期浏览历史、兴趣画像 | `PlatformExploration[]` |
| `analysis/discoveryScoring.ts` | 标题×2/摘要×0.6 词向量与兴趣画像余弦匹配 + 意图加分 + 新鲜度（上限 25）+ 域名亲和（上限 12）+ 搜索来源加分（16）+ 负向惩罚；MMR（λ=0.72）多样性重排，单域名上限 3 | 候选文章、兴趣画像、已读 URL | 带 `score`（0–100）、`relevance` 和 `reasons` 的候选 |
| `analysis/contentParser.ts` | RSS/Atom XML 解析、HTML 订阅链接发现、正文抽取、内容 diff 摘要、搜索引擎结果 HTML 解析 | XML / HTML | 结构化条目与变更摘要 |
| `search/searchService.ts` | MiniSearch 倒排索引（标题权重 3、域名 2.4、URL 1.2，中文 bigram，英文前缀/模糊匹配） | 全量历史记录 | 分页检索结果与耗时 |

## 3. 向量数据库与 Embedding 实现现状

- 项目中**没有独立的向量数据库，也没有神经网络 Embedding 模型**。
- 现有“向量”是 `analysis/textFeatures.ts` 生成的**本地稀疏词项向量**（键为分词词项，值为 TF/IDF 加权归一化浮点数），存储在 `topics.centroid`（普通 JSON 字段）中，通过余弦相似度计算。
- 这一方案完全本地、零下载、可解释、零外部 API，符合隐私硬约束。本次升级继续复用该词项向量体系，不引入外部向量库或云端推理。

## 4. 页面组件清单

- 页面（`pages/`）：
  - `DashboardView.vue`：今日简报、4 类洞察卡、主题卡网格、发现入口横幅、导入历史弹窗。
  - `DiscoverView.vue`：权限横幅 + 三个子 Tab（发现 / 关注 / 偏好设置）。
  - `HistoryView.vue`：时间线与按主题聚合双视图、筛选、批量删除。
  - `SearchView.vue`：MiniSearch 关键词检索、域名/日期筛选、索引重建、删除。
  - `BackupView.vue`：JSON/ZIP 导出、拖拽导入预检与合并/替换恢复。
  - `SettingsView.vue`：排除域名、存储持久化、导入历史、清空数据。
- 关键组件（`components/`）：
  - 框架：`SidebarNav.vue`（中英双行导航）、`TopBar.vue`（全局搜索 + 状态胶囊 + 刷新）、`ToastStack.vue`、`ConfirmDialog.vue`。
  - 简报/主题：`InsightCard.vue`（显示“可解释评分”数值）、`TopicCard.vue`、`TopicDetailModal.vue`。
  - 发现/关注：`DiscoverySection.vue`（4 个 KPI 统计大卡、分类 chips、卡片/列表切换、5 个卡片操作按钮）、`FollowingSection.vue`、`DiscoverPreferences.vue`（兴趣主题减少/恢复、自定义兴趣、开关与高级设置）、`UpdateDetailModal.vue`。
  - 历史：`HistoryList.vue`、`HighlightText.vue`、`ProgressBar.vue`。

## 5. 问题与风险清单（本次重点解决项）

1. **Dashboard 10 秒理解成本高**：
   - 顶部蓝色到靛蓝大面积渐变横幅 + 大段文字简报，信息层次弱；摘要充斥“原始记录、重合压缩率”等技术口径，普通用户扫一眼抓不到重点。
   - 缺少直观的今日真实活动指标（今天看了多少页、专注多久）和近期兴趣升降趋势。
   - 4 张洞察卡中包含“重复与重合收敛”数据清洗卡片，与“接着读哪篇”目标混杂，并显示“可解释评分 83”等算法数字，像后台管理报表。
2. **Discover 10 秒找到值得读的内容困难（核心痛点）**：
   - 首屏被 4 张 KPI 统计卡、摘要行、黄色更新提示条、分类胶囊、排序与视图开关占据，正文卡片被挤到首屏下方；这像运营后台而非阅读产品。
   - 卡片信息噪音重：来源胶囊 + 彩色分类标签 + 发现时间 + `#主题` 标签 + 最多 2 个理由胶囊 + 底栏 5 个按钮，标题和摘要反而被弱化；`indigo` 与 `blue` 品牌色混用。
   - **算法口径失衡**：新鲜度权重最高达 25 分，而总分门槛仅 18 分；只要余弦相似度刚够 0.06，即使内容很弱也能凭新鲜度拿到 25+ 分进入推荐，导致低相关内容混入。
   - **推荐分数陈旧**：`recommendations` 表只存抓取当时的分数；用户点踩、屏蔽主题或新增自定义兴趣后，`getOverview()` 仅按旧分重排，反馈不能及时影响已有候选排序（只有点踩单条立即隐藏）。
   - **跨源近似重复**：仅按完全归一化标题去重，同一事件不同来源改几个字标题仍会并排出现；公开搜索加分（+16）偏高。
   - **兴趣推断缺置信度与证据**：兴趣直接以确定口吻出现在标签里，缺少“推测置信度、推断依据、当场纠正”的轻量入口（现有纠正入口藏在「偏好设置」三级 Tab 中）。
3. **视觉风格偏管理软件**：
   - 侧边栏每项都是英文标题 + 中文副标题两行结构；KPI 数字卡、彩色徽标、多色胶囊、渐变横幅、重边框层级堆叠较多。
   - 品牌色在 blue-600 与 indigo-600 间摇摆，未形成克制统一的单品牌色。
4. **工程与兼容风险（必须守住）**：
   - E2E（`scripts/e2e-extension.mjs`）依赖若干既有选择器（如 `nav a` 6 个、`[data-topic-card]`、`[data-insight-type]`、`data-discovery-entry`、`data-discovery-stat`、`data-recommendation-card`、`set-list-view`、各弹窗 aria-label 等）。改造时保留关键 data 属性或同步更新 E2E 断言。
   - 单元测试断言 `buildDigestSummary` 含“线索复盘/未读取网页正文”，断言 `selectDiverseRecommendations` 单域名上限 3。保留底层契约，在展示层做减法。
   - MV3 Service Worker 生命周期与可选主机权限不可破坏；不引入新权限、不做 schema 迁移。

## 6. 可复用模块清单

- 直接复用（不改契约）：
  - `analysis/canonical.ts`、`analysis/textFeatures.ts`（分词、向量、余弦）、`analysis/valueScore.ts`。
  - `analysis/interestProfile.ts`（扩展置信度与证据字段，保持返回结构向后兼容）。
  - `analysis/discoveryScoring.ts`（调整权重、质量门槛与跨源近似去重、自然语言单句理由，保留导出函数名与签名）。
  - `analysis/contentParser.ts`（RSS/正文/diff 解析）、`collectors/webCrawler.ts`（安全超时、字节上限、SSRF 校验）。
  - `database/*Repository`、`services/insightService.ts`、`services/discoveryService.ts`（增量修改方法，不改表结构）。
  - `services/permissionService.ts`、`utils/urlSafety.ts`、`utils/trackPage.ts`。
  - `InsightCard.vue`（精简约分数字样与冗长说明）、`TopicCard.vue`（保留 data 属性与详情交互）、`DiscoverPreferences.vue`（逻辑复用，视觉微调）。
  - `search/searchService.ts`（在其上封装统一检索接口，预留语义检索 provider 接口）。

## 7. 升级边界确认

- 不删除任何现有功能（搜索、主题改名/目标/状态、投票、收藏、关注、跟踪 diff、备份恢复全部保留）。
- 不更换数据库、不做不可逆迁移、不申请新权限、不接外部大模型。
- 优先级：稳定性 > 用户体验 > 智能能力 > 新功能数量。
