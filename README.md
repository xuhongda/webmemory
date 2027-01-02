# WebMemory

**浏览器记得你读过什么，WebMemory 把它变成每天真正值得打开的内容。**

一个浏览器扩展（Microsoft Edge / Chrome）：自动记录你真正读过的网页，在本地聚成主题、生成简报，再**用你自己的阅读兴趣，从公开来源里挑内容给你看**——不注册账号、不上传兴趣画像、也不借用你在任何平台的登录态。**所有数据只留在你自己的电脑上。**

> Microsoft Edge 加载项商店：提交审核中，上架后可直接安装。当前可先用下方离线方式安装。

---

## 一、它能帮你做什么

### 1. 「为你发现」：用你自己读过的网页，挑你该看的内容

市面上的推荐流都在读平台给你的信号（你刷过什么视频、社区投了什么票），或者干脆把兴趣画像传到云上。WebMemory 的做法是反过来：

- **画像来自你自己的浏览注意力**：停留时长、回访次数、阅读深度，而不是你点了哪个赞。你在任何网站上的阅读都算数，不限于某一个平台。
- **来源按你的兴趣现场挑**：没有订阅源时，从 25 个公开源（教育、科学、AI、编程、科技、商业、人文、设计、旅行）里挑与你关心题材最接近的那些，题材不重复；你换了关注方向，源也跟着换。
- **推给每一条都说得清理由**：「来自你常看的 xx，近期更新」「你反复搜索过这个主题」——不是黑箱排序。
- **不出设备、不登录平台**：抓的是公开 RSS，不需要你的 B 站／小红书／X 账号，兴趣画像也只存在本地数据库里。
- **有反馈就能变准**：每条都可以「感兴趣 / 不感兴趣 / 收藏 / 跟踪更新」，「不感兴趣」会真的把它压下去。

### 2. 其它四件事

- **找回「我上次查到哪了」**：几十个标签页关掉之后，主题线索、停留时长和当时的搜索词都还在，继续研究不必从头再搜一遍。
- **看清自己最近在研究什么**：今日简报把最近访问折叠成几条主线，而不是一长串时间流水。
- **发现该补的缺口**：反复搜索却没找到答案的意图、值得再读一遍的深度内容，会被单独指出来。
- **不必信任任何云服务**：记录、备份、分析全部在本机完成，随时可导出、可删除、可整库搬走。

**适合谁**：长期收集资料的人、写论文/备课/做技术调研的人、不愿把浏览记录交给云端笔记或追踪服务的人。

---

## 二、界面预览

| 为你发现：每条都写明为什么推荐给你 | 今日简报 |
| --- | --- |
| ![为你发现](store/screenshots/07-discover.png) | ![今日简报](store/screenshots/01-dashboard.png) |

| 主题线索 | 主题详情 |
| --- | --- |
| ![主题线索](store/screenshots/02-topics.png) | ![主题详情](store/screenshots/03-topic-detail.png) |

| 全文搜索 | 历史记录 |
| --- | --- |
| ![全文搜索](store/screenshots/04-search.png) | ![历史记录](store/screenshots/05-history.png) |

| 备份与恢复 | |
| --- | --- |
| ![备份恢复](store/screenshots/06-backup.png) | |

---

## 三、安装：三种方式，任选一种

### 方式 1：从 Releases 下载（推荐给普通用户）

1. 打开 [Releases](https://github.com/xuhongda/webmemory/releases/latest)，下载 `WebMemory-1.0.0.zip`（可用同页 `SHA256SUMS.txt` 校验）。
2. 解压到一个固定目录，例如 `D:\Extensions\WebMemory`；确认该目录第一层就能看到 `manifest.json`、`background.js`、`manager.html`（不要多套一层文件夹）。
3. Chrome 打开 `chrome://extensions`，Edge 打开 `edge://extensions`。
4. 打开**开发者模式**（Chrome 在右上角，Edge 在左下角）。
5. 点击**加载已解压的扩展程序 / 加载解压缩的扩展**，选择第 2 步的目录。
6. 点工具栏的拼图图标，把 **WebMemory** 固定出来；点击蓝色图标即可打开管理页面。

> Chrome 与 Edge 共用同一个 ZIP 包，不需要分开下载。

### 方式 2：从源码构建

```bash
npm install
npm run release   # 产出 release/WebMemory-1.0.0.zip 与 release/WebMemory/ 解压目录
```

然后按方式 1 的第 3～6 步加载 `release/WebMemory`。

### 方式 3：开发者热重载

```bash
npm install
npm run dev       # 输出到 .output/chrome-mv3，保存即热更新
```

在 `chrome://extensions` / `edge://extensions` 开发者模式下加载 `.output/chrome-mv3`。

---

## 四、五分钟上手

1. **第一次打开会自动导入浏览器仍保留的全部历史**：扩展也会持续记录后续访问；浏览器已清除或超过保留期的记录无法恢复。
2. **看「今日简报」**：了解最近的研究主线，卡片上的「有用 / 减少推荐」会调整后续推荐。
3. **点开一个主题**：给它改个名字、写一句研究目标（例如"给八年级备一节浮力课"），之后再回来主题不会散。
4. **搜索页找旧页面**：标题、域名、URL 都能搜，中文分词、英文前缀都支持。
5. **备份一次**：Backup 页导出 ZIP（带校验值），换电脑或重装浏览器时可直接恢复。

**几个常见用法**

- 正在写东西：把主题标成「研究中」，暂停掉无关主题，首页只看当前线索。
- 想找回某页：搜关键词 → 主题聚合视图 → 直接打开原网页。
- 怕丢数据：先导出一次 ZIP，再谈清理和迁移。
- 不想被记录某类站点：Settings 里加排除域名（自动匹配子域名）。

---

## 五、功能一览

**今日简报（Dashboard）** — 近 180 天窗口的线索复盘：高频主题词、重合压缩率、继续研究/未解决检索/遗忘拾遗等可解释推荐卡片；正在研究的主题卡片可改标题、写研究目标、切换研究中/暂停/归档状态；可手动导入历史。

**历史记录（History）** — 时间流水 + 主题聚合双视图；按今天/昨天/日期分组，域名与日期筛选、排序、分页；单条删除与批量删除（只删 WebMemory 本地库，不动浏览器原生历史）。

**为你发现（Discover）** — 页面内分 **推荐内容 / 关注与订阅** 两个子入口（兼容旧 `?tab=tracking|sources|feeds` 链接）：来源的添加和来源列表统一收在「关注与订阅」，输入框获得焦点或点「看看推荐源」即可从按兴趣挑出的候选源一键添加，已订阅的标「已添加」；推荐偏好（默认检查频率、搜索来源、缓存清理）折叠在推荐内容页底部。基于活跃主题、自定义兴趣与反馈在本地生成兴趣画像，从常访站点发现公开 RSS/Atom 并推荐内容；**没有可用订阅源时，按你的兴趣画像从 25 个内置公开源里挑（教育 / 科学 / AI / 编程 / 科技 / 商业 / 人文 / 设计 / 旅行，同一题材家族不重复）**，首次进入自动抓一轮并在页面上显示进度，不需要你点「刷新发现」；若个性化匹配为零则从已抓取来源按新鲜度补位，保证推荐列表在正常网络下不为空；**推荐卡会显示条目自带的封面图（enclosure / media 标签 / 正文首图），并按来源站点轮转交织，首屏不会被同一家灌满**；对没有公开 RSS 的常访平台（小红书、抖音、哔哩哔哩、知乎、微博），基于本地历史生成「常访平台探索」卡片，点击兴趣词直接打开平台内搜索页，也可以按需点击「公开搜索补充」，在你授权后按系统语言推荐百度、必应或 DuckDuckGo，并以 `site:` 限定补充公开结果，不抓取平台接口、不读取登录内容；支持分类/排序/卡片与列表视图、收藏（清缓存也保留）、「感兴趣 / 不感兴趣」与加入关注。**联网搜索必须由你勾选检索词并确认后才发出**。偏好设置只放智能推荐、自动发现、重要更新通知、兴趣主题屏蔽/自定义兴趣与高级默认项。

**关注与更新对比** — 一个输入框添加网页、栏目、RSS/Atom 或 GitHub Release，自动识别类型并统一展示状态；首次抓取保存正文快照，后续变化在本地做逐行差异对比，过滤时间/计数等噪声，轻微改动记为「一般更新」，只有重要更新才发系统通知（同一事件不重复通知）。

**右键跟踪此网页** — 在任意 `http/https` 网页右键菜单只提供一个 WebMemory 入口「跟踪此网页」；点击后立即写入轻量跟踪记录（不等待网络），并在同一次点击手势内申请可选站点权限，随后后台异步抓取基准快照。重复点击不会重复跟踪，已暂停页面会恢复；支持在「为你发现 → 关注更新」里查看、暂停、恢复与取消。已授权时定期检查会携带 `ETag` / `Last-Modified` 条件请求，HTTP 304 直接跳过正文下载与新快照；取消跟踪后，进行中的异步检查不会复活记录或写入更新。未授权时记录保留并提示权限状态，授权后由定时任务自动补齐检查。

**全文搜索（Search）** — 纯本地索引，标题加权最高，其次域名、URL；相关度/最近访问/访问次数排序，关键词高亮。

**备份与恢复（Backup）** — JSON 明细导出（含收藏/订阅源/关注页面）、ZIP 完整备份（11 张表计数与 SHA-256 校验）、导入预检（格式/版本/记录数/重叠数/发现数据数量）、合并导入与清空后恢复（保留收藏与关注并按合并语义补齐，写入在单个事务中完成，失败自动回滚）。

**设置（Settings）** — 浏览记录与停留时长估算始终自动运行，不提供开关；可管理排除域名、手动导入历史、数据库信息与持久化存储保护。

---

## 六、隐私：默认全部留在本地

- 记录、主题、简报、停留时长估算与设置只存在浏览器本地数据库（IndexedDB `WebMemoryDB`），不发送到任何服务器。
- 没有账号体系，没有第三方统计脚本，不请求第三方 favicon 服务，也没有云端 AI。
- 安装时**不申请全站访问权限**，也不会向网页注入脚本；日常的历史记录、主题分析、搜索都不读取网页正文。
- 只有你在「发现 / 关注」里主动操作（「授权并开启」、添加关注、右键「跟踪此网页」等）时，才会申请站点访问权限去抓取 RSS 或你指定的页面；抓到的内容在本地清洗比对，不上传。右键跟踪在未授权时也会先保存轻量记录，但不会发起任何网络请求，授权后才开始检查。
- 「常访平台探索」只基于本地已记录的历史生成搜索入口，不会自动抓取小红书、抖音等平台页面；点击兴趣词只会在浏览器新标签页打开对应平台搜索页，只有点击「公开搜索补充」并授权后才按需请求公开搜索结果页。
- 收藏、关注列表、页面更新、正文快照与推荐缓存同样只保存在本地 IndexedDB（`favorites` / `feeds` / `trackedPages` / `pageUpdates` / `pageSnapshots` / `recommendations`）。
- 外部抓取前会做 URL 安全校验（只允许公网 http/https，拦截 localhost、内网 IP/主机名、云元数据地址与 `file:`、`javascript:` 等协议）；抓取器还会校验最终响应 URL。受 MV3 限制无法读取手动重定向的 `Location`，中间跳转的残余风险与边界见 [权限说明](#九权限说明与采集边界)。
- 处理的是公开内容，不绕过登录、验证码或付费墙；抓取的网页正文仅作为本地纯文本展示，不执行页面脚本。
- 备份只写到你主动选择的位置；卸载扩展会删除自身数据，卸载前请先导出备份。

完整权限清单与采集边界见 [权限说明](#九权限说明与采集边界)。

---

## English

**WebMemory is a local-first browsing memory manager for Microsoft Edge and Chrome.** It records the pages you visit, merges duplicates by URL, and turns them into topic clusters, a daily digest and suggestions on what to continue — plus instant full-text search, JSON export, and one-click ZIP backup and restore.

Everything stays on your machine: records, digests and settings live in the browser's local IndexedDB. There is no account, no server, no remote code and no cloud AI.

**Install (offline build)**

1. Download `WebMemory-1.0.0.zip` from [Releases](https://github.com/xuhongda/webmemory/releases/latest) and unzip it into a fixed folder (the folder must contain `manifest.json` at its top level).
2. Open `edge://extensions` or `chrome://extensions`, enable **Developer mode**.
3. Choose **Load unpacked**, select that folder, then pin WebMemory to the toolbar.

**First five minutes**: import your history for a chosen range → read the daily digest → open one topic and give it a title and a goal → search an old page → export a ZIP backup.

**Optional network features**: feed subscriptions, page-change tracking and confirmed search require explicit site access granted by you; nothing is fetched before that. Page content is compared locally and never uploaded.

---

## 七、技术栈

- **WXT 0.21** — 扩展工程与构建框架
- **Vue 3.5 + vue-router** — 管理界面与路由
- **TypeScript 6 + Vite 8** — 类型与构建
- **Chrome Manifest V3** — 扩展标准，后台为 Service Worker
- **Dexie.js 4.4** — IndexedDB 数据库、索引与版本升级
- **MiniSearch 7.3** — 纯本地全文检索
- **Tailwind CSS 4** — 界面样式
- **ZIP.js 2.31** — ZIP 备份与恢复

## 八、交付物与构建

`npm run release` 之后：

| 路径 | 说明 |
| --- | --- |
| `release/WebMemory-1.0.0.zip` | 通用安装包，Chrome 与 Edge 共用 |
| `release/WebMemory/` | 解压好的扩展目录，可直接加载（本地构建产物，未纳入版本控制） |
| `release/SHA256SUMS.txt` | ZIP 包的 SHA-256 校验值 |
| `.output/chrome-mv3/` | WXT 单次生产构建目录 |

> Windows 上的品牌版 Chrome 与 Edge 通常会阻止安装未经商店或企业策略签名的 `.crx`，因此离线交付采用 Chromium 官方支持的「ZIP 解压 + 开发者模式加载」。上架商店时上传同一个 ZIP 即可。

### 环境与命令

需要 Node.js 20.19+（推荐 22 LTS / 24）、npm 10+。

```bash
npm install        # 安装依赖（postinstall 自动执行 wxt prepare）
npm run compile    # 类型检查
npm test           # 单元/集成/性能测试
npm run dev        # 开发模式（.output/chrome-mv3，热更新）
npm run build      # 生产构建
npm run zip        # 打包 ZIP
npm run release    # 清理 + 构建 + ZIP + 解压目录 + SHA256SUMS
npm run test:e2e   # 真实浏览器端到端测试
```

## 九、权限说明与采集边界

`manifest.json` 仅申请：

| 权限 | 用途 |
| --- | --- |
| `history` | 读取浏览器当前保留的全部历史（首次导入/增量同步）并监听 `chrome.history.onVisited` |
| `tabs` | 读取当前活动标签页 URL，用于估算前台停留时长 |
| `idle` | 系统空闲 60 秒时暂停计入停留时长 |
| `storage` | 记录采集异常状态与停留时长会话分段 |
| `alarms` | 每分钟增量对账并结算停留时长 |
| `downloads` | 系统不支持 `showSaveFilePicker` 时以「另存为」保存导出文件 |
| `notifications` | 关注页面出现重要更新时推送系统通知，以及右键跟踪结果的状态提示 |
| `contextMenus` | 在网页右键菜单中提供唯一一个「跟踪此网页」入口 |
| `optional_host_permissions`（`http://*/*`、`https://*/*`） | **安装时不授予**；仅在你主动点「授权并开启 / 添加关注 / 刷新发现 / 确认搜索」时申请，用于抓取公开 RSS、你关注的页面与确认后的搜索页 |

- 扩展安装时不会获得 `<all_urls>` 或常驻主机权限，没有 `scripting`，不注入内容脚本；常规记录、主题简报与停留时长完全不读取网页正文（停留时长由标签页切换、窗口焦点与空闲状态估算，写入本地 `totalDwellMs`，单段上限 45 秒、单次增量上限 120 秒）。
- 所有外部抓取入口统一经 `utils/urlSafety.ts` 校验：仅允许公网 `http/https`，拦截 `localhost`、内网主机名、`.local/.lan/.corp/.internal`、云元数据地址、私网/链路本地/组播地址、带用户名密码的 URL 以及 `file:` / `ftp:` / `javascript:` 等协议；不绕过登录、验证码或付费墙。
- **重定向残余风险**：MV3 后台中 `fetch(..., {redirect:'manual'})` 对跨源重定向返回 `opaqueredirect` 且读不到 `Location`，因此抓取器采用「首跳 URL 公网校验 + 最终 `response.url` 公网校验」；若公网页面中途跳向内网再返回，理论上仍存在中间跳转访问的残余风险，本版不启用全局 DNR 规则。
- `chrome.history` 数据受浏览器历史保留策略、隐私模式等限制，不等同于网络日志，只采集有效的 `http(s)` 页面 URL。

## 十、MV3 Service Worker 设计

- `onVisited`、`onAlarm` 等监听器在后台入口顶层同步注册，Worker 每次启动自动重绑。
- 不使用 `setTimeout` 延迟落库：实时事件进入微任务 Promise 串行队列，立即启动 IndexedDB 事务与 History 查询。
- `onVisited` 首触发常无标题/`visitCount`，实时处理用 `chrome.history.getVisits()` 取准确次数，随后 `history.search` 增量对账补标题。
- `chrome.alarms` 每分钟唤醒对账，Worker 冷启动也会同步一次（回溯 10 分钟重叠窗口）。
- 关注检查与订阅刷新由 15 分钟闹钟驱动：未授权主机权限直接跳过；已授权时检查最多 5 个到期页面（单页 12 秒超时、2.5MB 上限），携带 `ETag` / `Last-Modified` 条件请求并在 304 时跳过正文下载与新快照，再按 45 分钟节流刷新最多 4 个订阅源并重算推荐缓存。
- 右键菜单在 `onInstalled` / `onStartup` 时重建，始终只注册一个固定 ID 菜单项；点击后先同步申请权限并立即落库轻量记录，首个页面检查异步执行，不阻塞浏览。

## 十一、测试

`npm test` 覆盖采集规范化与排除、实时队列、Dexie 索引与 v1→v5 版本升级、停留时长合并语义、主题聚类、兴趣画像与推荐排序、RSS/Atom 与搜索页解析、正文清洗与差异摘要、URL 公网安全校验与 SSRF 拦截、统一关注添加/识别与状态、收藏/视图偏好/主题屏蔽/自定义兴趣/反馈、定时刷新、页面快照与噪声过滤/重要更新分级/通知去重与并发锁、右键菜单唯一项注册与同步权限手势、轻量落库与异步首检、ETag/Last-Modified 条件请求与 304 跳过快照、取消跟踪竞态不复活、状态通知点击跳转、常访平台探索本地聚合/站内搜索跳转与公开搜索补充/无 RSS 平台跳过探测、discover 备份导出与清洗上限/合并与替换恢复、Schema v5 导出与 ZIP 校验、导入预检与篡改拒绝、跨分块事务回滚、12,000 条数据全流程等（**31 个测试文件、184 项测试**）。

`npm run test:e2e` 使用独立临时配置目录启动真实浏览器（不读你的个人 Profile，并带 `--no-proxy-server` 避免系统代理干扰本地映射域名），验证实时采集、停留时长写入、Dashboard 轻量入口与 Discover 三个子页、统一添加 RSS 关注、推荐统计/收藏与列表视图刷新持久化、偏好设置开关、SSRF 拦截 127.0.0.1、页面更新差异摘要与更新详情弹窗的逐行对比/标为已读/暂停恢复/取消关注、JSON 与 ZIP 导出（Schema v5、discover 数据、11 张表计数）、非法导入拒绝与 JSON 合并恢复、Service Worker 重启后继续采集等。

本仓库交付前实测：`npm run compile` 通过；`npm test` 31 个测试文件、184 项测试全部通过；`npm run build` 通过；常访平台探索卡片、站内搜索跳转与公开搜索补充已在真实 Chromium 扩展环境中验证。

## 十二、目录结构

```text
entrypoints/   扩展入口（background.ts Service Worker、manager/ 管理页）
app/           Vue 根组件、Hash Router、全局 UI 状态
analysis/      主题聚类与简报、兴趣画像与推荐打分、RSS/搜索解析与正文差异
components/    侧边栏、历史列表、主题卡片与详情弹窗、Discovery/Following/DiscoverPreferences/UpdateDetailModal 等组件
pages/         Dashboard、History、Discover、Search、Backup、Settings
services/      历史、设置、洞察、发现 discovery、关注 following、跟踪 tracking、右键跟踪 contextMenuTracking、配置与权限申请、导入导出
database/      Dexie 实例、Schema 版本与仓储层（含 discoveryRepository）
collectors/    历史采集器、实时队列、停留时长估算、带限额与安全校验的抓取器
utils/         URL/域名与公网安全校验 urlSafety、日期、事件广播等
search/        MiniSearch 索引服务与高亮
backup/        JSON 导出、ZIP 打包/读取、SHA-256 与导入校验
types/ styles/ tests/ scripts/ docs/ store/
```

更多文档：[数据库结构](docs/database-schema.md) · [备份格式](docs/backup-format.md) · [Edge 安装与更新](docs/edge-installation.md) · [隐私政策](docs/privacy.html)

## 十三、参与与反馈

- 发现 bug 或有功能建议：[新建 Issue](https://github.com/xuhongda/webmemory/issues)
- 想改代码：Fork 后提交 PR，提交前请跑 `npm run compile` 与 `npm test`
- 如果它确实帮你找回了几次「查过但忘了」的资料，欢迎点个 Star，让更多人看到它。

## License

未声明许可前，保留所有权利；如需在其它项目中使用，请先开 Issue 沟通。
