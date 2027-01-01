# WebMemory

**你的浏览器每天帮你查了很多东西，WebMemory 帮你把它们记住、理清，并且在需要的时候找回来。**

一个浏览器扩展（Microsoft Edge / Chrome），自动记录你访问过的网页，在本地整理成主题、简报和继续阅读建议，并提供全文搜索与一键备份。**所有数据只留在你自己的电脑上，不上传、不注册、不联网分析。**

> Microsoft Edge 加载项商店：已提交审核（版本 1.0.0），上架后可直接安装。当前可先用下方离线方式安装。

---

## 一、它能帮你做什么

- **找回"我上次查到哪了"**：几十个标签页关掉之后，主题线索、停留时长和当时的搜索词都还在，继续研究不必从头再搜一遍。
- **看清自己最近在研究什么**：今日简报把最近访问折叠成几条主线，而不是一长串时间流水。
- **发现该补的缺口**：反复搜索却没找到答案的意图、买过又忘的页面、值得再读一遍的深度内容，会被单独指出来。
- **不必信任任何云服务**：记录、备份、分析全部在本机完成，随时可导出、可删除、可整库搬走。

**适合谁**：长期收集资料的人、写论文/备课/做技术调研的人、不愿把浏览记录交给云端笔记或追踪服务的人。

---

## 二、界面预览

| 今日简报 | 主题线索 |
| --- | --- |
| ![今日简报](store/screenshots/01-dashboard.png) | ![主题线索](store/screenshots/02-topics.png) |

| 主题详情 | 全文搜索 |
| --- | --- |
| ![主题详情](store/screenshots/03-topic-detail.png) | ![全文搜索](store/screenshots/04-search.png) |

| 历史记录 | 备份与恢复 |
| --- | --- |
| ![历史记录](store/screenshots/05-history.png) | ![备份恢复](store/screenshots/06-backup.png) |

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

1. **第一次打开会问你要不要导入历史**：可选最近 7 / 30 / 90 / 180 / 365 天或全部，扩展默认自动记录后续访问。
2. **看「今日简报」**：了解最近的研究主线，卡片上的「有用 / 减少推荐」会调整后续推荐。
3. **点开一个主题**：给它改个名字、写一句研究目标（例如"给八年级备一节浮力课"），之后再回来主题不会散。
4. **搜索页找旧页面**：标题、域名、URL 都能搜，中文分词、英文前缀都支持。
5. **备份一次**：Backup 页导出 ZIP（带校验值），换电脑或重装浏览器时可直接恢复。

**几个常见用法**

- 正在写东西：把主题标成「研究中」，暂停掉无关主题，首页只看当前线索。
- 想找回某页：搜关键词 → 主题聚合视图 → 直接打开原网页。
- 怕丢数据：先导出一次 ZIP，再谈清理和迁移。
- 不想被记录某类站点：Settings 里加排除域名（自动匹配子域名），或一键暂停记录。

---

## 五、功能一览

**今日简报（Dashboard）** — 近 180 天窗口的线索复盘：高频主题词、重合压缩率、继续研究/未解决检索/遗忘拾遗等可解释推荐卡片；正在研究的主题卡片可改标题、写研究目标、切换研究中/暂停/归档状态；可手动导入历史。

**历史记录（History）** — 时间流水 + 主题聚合双视图；按今天/昨天/日期分组，域名与日期筛选、排序、分页；单条删除与批量删除（只删 WebMemory 本地库，不动浏览器原生历史）。

**为你发现（Discover）** — 基于活跃主题与未解决意图在本地生成兴趣画像，自动从常访站点发现公开 RSS/Atom 并推荐内容；卡片可收藏、可「感兴趣 / 不感兴趣」、可加入关注；**联网搜索必须由你勾选检索词并确认后才发出**。

**关注更新** — 一个输入框添加网页、栏目、RSS/Atom 或 GitHub Release，自动识别类型；网页正文变化会在本地做差异对比，只有重要更新才发系统通知，点通知直接打开页面。

**全文搜索（Search）** — 纯本地索引，标题加权最高，其次域名、URL；相关度/最近访问/访问次数排序，关键词高亮。

**备份与恢复（Backup）** — JSON 明细导出、ZIP 完整备份（含 SHA-256 校验）、导入预检（格式/版本/记录数/重叠数）、合并导入与清空后恢复，写入在单个事务中完成，失败自动回滚。

**设置（Settings）** — 记录开关、停留时长估算开关、排除域名、手动导入历史、数据库信息与持久化存储保护。

---

## 六、隐私：默认全部留在本地

- 记录、主题、简报、停留时长估算与设置只存在浏览器本地数据库（IndexedDB `WebMemoryDB`），不发送到任何服务器。
- 没有账号体系，没有第三方统计脚本，不请求第三方 favicon 服务，也没有云端 AI。
- 安装时**不申请全站访问权限**，也不会向网页注入脚本；日常的历史记录、主题分析、搜索都不读取网页正文。
- 只有你在「发现 / 关注」里主动点「授权并开启」后，才临时获得站点访问权限去抓取 RSS 或你指定的页面；抓到的内容在本地清洗比对，不上传。
- 外部抓取前会做 URL 安全校验（只允许公网 http/https，拦截内网、云元数据地址与 `file:`、`javascript:` 等协议）。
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
| `history` | 读取浏览器历史（初始化/增量导入）并监听 `chrome.history.onVisited` |
| `tabs` | 读取当前活动标签页 URL，用于估算前台停留时长 |
| `idle` | 系统空闲 60 秒时暂停计入停留时长 |
| `storage` | 记录采集异常状态与停留时长会话分段 |
| `alarms` | 每分钟增量对账并结算停留时长 |
| `downloads` | 系统不支持 `showSaveFilePicker` 时以「另存为」保存导出文件 |
| `notifications` | 跟踪页面正文更新时推送系统通知 |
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
- 关注检查与订阅刷新由 15 分钟闹钟驱动：未授权主机权限直接跳过；已授权时检查最多 5 个到期页面（单页 12 秒超时、2.5MB 上限），再按 45 分钟节流刷新最多 4 个订阅源并重算推荐缓存。

## 十一、测试

`npm test` 覆盖采集规范化与排除、实时队列、Dexie 索引与版本升级、停留时长合并语义、主题聚类、兴趣画像与 MMR 排序、RSS/Atom 与搜索页解析、正文清洗与差异摘要、跟踪检测与通知、备份恢复与篡改拒绝、跨分块事务回滚、12,000 条数据全流程等（**12 个测试文件、55 项测试**）。

`npm run test:e2e` 使用独立临时配置目录启动真实浏览器（不读你的个人 Profile），验证实时采集、停留时长写入、六个页面交互、真实 RSS 抓取、页面变更通知、ZIP/JSON 导出、Service Worker 重启后继续采集等。

本仓库交付前实测：`npm run compile` 通过；`npm test` 12 文件 55 项全通过；`npm run release` 构建与打包通过；同一通用包在 Chromium 与真实 Edge 上的 E2E 全部通过，页面未捕获异常为 0。

## 十二、目录结构

```text
entrypoints/   扩展入口（background.ts Service Worker、manager/ 管理页）
app/           Vue 根组件、Hash Router、全局 UI 状态
analysis/      主题聚类与简报、兴趣画像与推荐打分、RSS/搜索解析与正文差异
components/    侧边栏、历史列表、主题卡片与详情弹窗、Discovery/Tracking 等组件
pages/         Dashboard、History、Discover、Search、Backup、Settings
services/      历史、设置、洞察、发现、跟踪、权限申请、导入导出
database/      Dexie 实例、Schema 版本与仓储层
collectors/    历史采集器、实时队列、停留时长估算、带限额的抓取器
search/        MiniSearch 索引服务与高亮
backup/        JSON 导出、ZIP 打包/读取、SHA-256 与导入校验
types/ utils/ styles/ tests/ scripts/ docs/ store/
```

更多文档：[数据库结构](docs/database-schema.md) · [备份格式](docs/backup-format.md) · [Edge 安装与更新](docs/edge-installation.md) · [隐私政策](docs/privacy.html)

## 十三、参与与反馈

- 发现 bug 或有功能建议：[新建 Issue](https://github.com/xuhongda/webmemory/issues)
- 想改代码：Fork 后提交 PR，提交前请跑 `npm run compile` 与 `npm test`
- 如果它确实帮你找回了几次「查过但忘了」的资料，欢迎点个 Star，让更多人看到它。

## License

未声明许可前，保留所有权利；如需在其它项目中使用，请先开 Issue 沟通。
