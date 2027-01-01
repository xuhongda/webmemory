# WebMemory

WebMemory 是一款**本地优先（Local-first）**的个人网页浏览记忆管理浏览器扩展，适用于 Google Chrome 与 Microsoft Edge（Manifest V3）。

它使用浏览器原生 `chrome.history` API 自动记录访问过的网页，按 URL 合并重复访问，在本地 IndexedDB 中保存记录，并提供**本地主题聚类、今日记忆简报、基于停留时长的价值评分与意图推荐**、全文搜索、历史管理、JSON 导出、ZIP 完整备份与原子恢复。**不上传任何浏览记录、不依赖云服务器、不调用外部 AI API、不要求注册账号。**

## 1. 技术栈

- **WXT 0.21**：浏览器扩展工程与构建框架
- **Vue 3.5 + vue-router**：管理界面与路由
- **TypeScript 6 + Vite 8**：类型系统与构建工具
- **Chrome Manifest V3**：扩展标准，后台为 Service Worker
- **Dexie.js 4.4**：IndexedDB 数据库、索引与版本升级
- **MiniSearch 7.3**：纯本地全文检索
- **Tailwind CSS 4**：浅色现代化界面样式
- **ZIP.js 2.31**：ZIP 备份与恢复

## 2. 交付物位置

完成 `npm run release` 后（本仓库已生成），可直接在 `release/` 目录找到：

Chrome 与 Edge 同为 Chromium + Manifest V3，因此全项目只保留**一个通用安装包**：

| 路径 | 说明 |
| --- | --- |
| `release/WebMemory-1.0.0.zip` | 通用安装 ZIP 包，Chrome 和 Edge 均可安装 |
| `release/WebMemory/` | 已解压好的扩展目录，两个浏览器都可直接加载（本地构建产物，未纳入版本控制，由 `npm run release` 生成） |
| `release/SHA256SUMS.txt` | 通用 ZIP 安装包的 SHA-256 校验值 |
| `.output/chrome-mv3/` | WXT 单次生产构建目录（同一个包用于两个浏览器） |

> 关于 `.crx`：Windows 上的品牌版 Chrome 和 Edge 通常会阻止安装未经应用商店或企业策略签名的 `.crx`。因此离线安装包采用 Chromium 官方支持的标准 **ZIP 解压 + 开发者模式加载** 方式交付。若需上架 Chrome Web Store 或 Microsoft Edge Add-ons，可直接上传同一个 ZIP 包分别提交。

## 3. Google Chrome 安装步骤

### 方式 A：直接加载已生成的目录（最省事）

1. 打开 Chrome，在地址栏访问 `chrome://extensions`。
2. 打开右上角的**开发者模式（Developer mode）**开关。
3. 点击左上角**加载已解压的扩展程序（Load unpacked）**。
4. 选择本项目中的 `D:\code\webmemory\release\WebMemory` 文件夹（也可以直接选择 `.output\chrome-mv3`）。
5. 扩展卡片出现 **WebMemory** 后，点击浏览器工具栏右侧拼图图标，将 WebMemory 固定到工具栏。
6. 点击工具栏上的蓝色 **W** 图标，即可打开管理页面（`manager.html`）。

### 方式 B：使用通用 ZIP 安装包

1. 将 `release/WebMemory-1.0.0.zip` 解压到一个**不会被移动或删除**的固定目录，例如 `D:\Extensions\WebMemory`。
2. 确认该目录第一层就有 `manifest.json`、`background.js`、`manager.html`（不要多套一层文件夹）。
3. 按上面“方式 A”的第 1～6 步加载该解压目录。

> 首次安装时，扩展默认开启自动记录，并自动尝试导入最近 90 天的浏览器历史。也可在 Dashboard 或 Settings 中手动选择导入最近 7/30/90/180/365 天或全部可用历史。

## 4. Microsoft Edge 安装说明（摘要）

1. 解压同一个 `release/WebMemory-1.0.0.zip` 到固定目录，或者直接使用现成的 `release/WebMemory/`。
2. Edge 地址栏打开 `edge://extensions`。
3. 打开左下角的**开发人员模式**。
4. 点击**加载解压缩的扩展**，选择包含 `manifest.json` 的解压目录。
5. 如需在 InPrivate 窗口也记录，可在扩展详情页手动开启“在 InPrivate 中允许”；默认不需要开启。

更完整的 Edge 图文式步骤、更新与卸载说明见 [`docs/edge-installation.md`](docs/edge-installation.md)。

## 5. 功能与页面

采用浅色桌面管理软件布局：左侧固定导航栏、顶部全局搜索框、右侧主内容区，支持窄屏响应式抽屉导航。

1. **Dashboard（今日记忆简报）**
   - 今日线索复盘摘要：近 180 天窗口内对标题、检索意图与前台停留时长联合分析，展示高频主题词与重合压缩率；支持手动“重新分析”。
   - 个性化线索推荐卡片：继续研究、未解决检索、遗忘拾遗、重复与重合收敛；每张卡片给出可解释依据，支持“有用 / 减少推荐”反馈、屏蔽主题与恢复。
   - 正在研究的主题：展示主题卡片（关键词、去重网页数、停留时长、重复检索信号、研究目标）；点击可打开“主题线索详情”修改自定义标题、研究目标、研究状态（研究中 / 暂停关注 / 已归档），查看页面价值分并做页面反馈，或删除主题分组（不删除原始历史）。
   - 基础统计：已记录网页数、累计访问次数、今日活跃页面、覆盖域名数、本地空间占用、最近浏览列表与高频域名。
   - 手动导入浏览器历史（可选时间范围，显示新增、更新和排除数量）。
2. **History（历史记录）**
   - 支持“按时间流水”和“按主题聚合”两种视图。
   - 时间流水视图：默认按最近访问时间倒序，按“今天 / 昨天 / 具体日期”分组；显示标题、URL、域名、最近访问时间、首次记录时间和访问次数；支持域名、起止日期筛选与排序、分页、每页条数切换。
   - 主题聚合视图：将 UTM 跟踪参数与同源重复 URL 自动合并，把搜索页归入意图证据；支持关键词筛选、状态筛选（仅研究中 / 全部 / 暂停 / 归档）与重新分析主题，点击卡片查看主题详情。
   - 单条删除、当前页全选、按日期分组选择、批量删除（带二次确认）。
   - 删除只作用于 WebMemory 本地库，不会擅自删除浏览器原生历史；若之后再次访问且开启记录，会重新采集。
3. **Search（历史搜索）**
   - MiniSearch 本地索引，支持标题、URL、域名搜索与中文分词、英文前缀匹配。
   - 标题加权最高，其次域名、URL；支持相关度、最近访问、访问次数排序。
   - 日期范围与域名组合筛选，标题、URL 与域名关键词 `<mark>` 安全高亮。
   - 数据变化后自动重建索引，大数据量分批索引避免长时间卡死界面。
4. **Backup（备份与恢复）**
   - 导出 JSON：包含全部记录（含停留时长估算字段）与元数据，并附带主题自定义标题、研究目标、状态、页面反馈与已屏蔽主题等洞察元数据，文件名形如 `WebMemory_backup_2026-12-31_18-30-00.json`。
   - 导出 ZIP 完整备份：`data.json` + `manifest.json` + `database-info.json`，带 SHA-256 校验值，并记录派生表（topics / topicPages / digests）数量。
   - 优先弹出系统“另存为”窗口自定义位置；不可用时回退 `chrome.downloads`（`saveAs: true`）。
   - 导入预检展示文件格式、版本、记录数、有效数、重复/无效数、与当前库重叠数和时间范围。
   - 支持**合并导入**与**清空后恢复**，全部写入在单个 Dexie 事务中完成，失败自动回滚；导入的主题元数据在下次分析时恢复，本地已有自定义优先保留。
5. **Settings（系统设置）**
   - 开启/暂停自动记录开关。
   - 开启/关闭“前台停留时长估算”开关（结合活动标签页、窗口焦点与系统空闲状态估算有效阅读时间）。
   - 排除域名添加与移除（自动匹配子域名）。
   - 手动初始化导入浏览器历史。
   - 导出、导入快捷入口与清除全部历史记录。
   - 显示数据库名、Schema 版本、Dexie 版本、表名、记录数、空间占用，支持申请持久化存储保护。

## 6. 权限说明与采集边界

`manifest.json` 仅申请：

| 权限 | 用途 |
| --- | --- |
| `history` | 读取浏览器历史（初始化/增量导入）和监听 `chrome.history.onVisited` |
| `tabs` | 读取当前活动标签页的 URL，用于估算前台停留时长 |
| `idle` | 查询系统空闲状态，60 秒无操作时暂停计入停留时长 |
| `storage` | 记录采集异常状态与停留时长会话分段，便于排查权限或浏览器异常 |
| `alarms` | 每分钟唤醒 Service Worker 做一次增量对账，并定期结算前台停留时长 |
| `downloads` | 当系统不支持 `showSaveFilePicker` 时通过“另存为”保存导出文件 |

扩展**没有申请** `<all_urls>`、`scripting` 或任何远程主机权限，不会向网页注入内容脚本，也不读取网页正文。停留时长仅通过标签页切换、窗口焦点与空闲状态事件估算并写入本地记录的 `totalDwellMs` 字段，单段结算上限 45 秒、单次增量上限 120 秒。

**采集边界说明：**`chrome.history` 数据受浏览器自身历史保留策略、隐私模式和浏览器机制限制，不等同于网络请求日志，也不保证捕获每一个网络请求或子资源请求。仅采集有效的 `http://` 和 `https://` 网页 URL。

## 7. MV3 Service Worker 设计

针对 Manifest V3 Service Worker 随时可能休眠/终止的特点，采集与后台任务做了如下设计：

- `chrome.history.onVisited`、`chrome.alarms.onAlarm` 等监听器都在后台入口顶层同步注册，每次 Worker 启动都会重新绑定。
- **不使用 `setTimeout` 延迟落库**：实时事件进入微任务 Promise 串行队列，立即启动 IndexedDB 事务和 Chrome History 查询，利用浏览器活动追踪保证写入完成，避免休眠吞掉队列。
- `onVisited` 首次触发时常常没有标题或 `visitCount`：实时处理通过 `chrome.history.getVisits()` 获取准确访问次数，并紧接着执行一次 `history.search` 增量对账补齐标题。
- `chrome.alarms` 每 **1 分钟**唤醒一次 Worker 执行增量对账；每次 Worker 冷启动也会执行一次增量同步，回溯最近同步点前 10 分钟覆盖重叠窗口。
- 设置中暂停记录后，实时队列、自动增量同步与停留时长结算都会停止写入；手动触发“导入浏览器历史”仍可由用户显式执行。
- 前台停留时长由 `collectors/attentionTracker.ts` 在标签页切换、地址变化、窗口失焦与系统空闲状态变化时结算上一时间段，并配合后台心跳闹钟定期落库；分段信息暂存在 `chrome.storage.session`，Service Worker 重启后可继续衔接。

## 8. 数据库与导入导出文档

- 数据库结构、索引和升级方案：[`docs/database-schema.md`](docs/database-schema.md)
- JSON / ZIP 格式、校验和、去重、原子事务与恢复流程：[`docs/backup-format.md`](docs/backup-format.md)
- Edge 安装与更新说明：[`docs/edge-installation.md`](docs/edge-installation.md)

简要信息：

- 数据库名：`WebMemoryDB`，当前 Schema 版本：`3`（支持从 v1 / v2 自动升级并保留数据）。
- 表：`history`（主键自增 `id`，`url` 唯一索引）、`settings`（`key` 唯一索引）、`topics`、`topicPages`、`digests`（后三者为可由原始历史重建的派生洞察表）。
- 支持导入 `formatVersion: 1` 且 `schemaVersion <= 3` 的备份；高版本 Schema 或篡改过校验值的 ZIP 会在写入前被拒绝。

## 9. 本地开发、构建与打包

### 环境要求

- Node.js 20.19+（推荐 Node.js 22 LTS 或 24，本仓库在 Node.js `24.13.1` 验证）
- npm 10+
- Google Chrome 或 Microsoft Edge

### 常用命令

```bash
# 安装依赖（postinstall 自动执行 wxt prepare）
npm install

# 类型检查与单元/性能测试
npm run compile
npm test

# 开发模式（输出到 .output/chrome-mv3，同一份产物可用于 Chrome 和 Edge）
npm run dev

# 生产构建与 ZIP 打包（单次构建）
npm run build          # 输出 .output/chrome-mv3
npm run zip            # 打包 ZIP

# 一键清理、单次构建并生成 release/ 通用 ZIP、解压目录和 SHA256SUMS.txt
npm run release
```

开发模式下如果 `wxt` 自动拉起浏览器后未看到扩展（新版品牌 Chrome 可能忽略命令行 `--load-extension`），可在 `chrome://extensions` 手动开启开发者模式并加载 `wxt` 输出的 `.output/chrome-mv3` 目录，保持 `npm run dev` 运行即可获得热重载更新。

## 10. 测试说明

### 单元、集成、回滚与性能测试

`npm test` 覆盖采集规范化与排除、访问次数查询、微任务实时队列、Dexie 索引与 v1/v2→v3 升级、停留时长本地日键与合并语义、主题聚类分析、洞察缓存失效与备份恢复、MiniSearch 中英文检索和高亮、JSON 分片导出、ZIP 打包与校验和、导入预检与篡改拒绝、跨分块大事务失败回滚、12,000 条数据全流程处理等（当前共 **10 个测试文件、46 项测试**）。

### 真实浏览器端到端测试

E2E 脚本（`scripts/e2e-extension.mjs`）使用独立临时配置目录启动浏览器，不读取你的个人浏览器 Profile，并自动关闭、清理临时文件。测试覆盖：

- 真实访问本地测试 HTTP 页面，验证 `chrome.history` 实时采集、标题、域名、重复访问次数合并。
- 保持标签页活跃并切换，验证前台停留时长估算写入 `totalDwellMs`。
- Dashboard 验证今日线索复盘、主题卡片、推荐卡片以及打开/关闭主题详情弹窗。
- History 页面验证“按主题聚合”视图、单条删除与批量删除。
- Settings 页面验证自动浏览记录开关、前台停留时长估算开关、排除域名并验证不入库。
- Search 页面搜索与 `<mark>` 高亮。
- 模拟标准 `showSaveFilePicker` 文件句柄验证自定义位置导出与日期文件名，校验 JSON 含 Schema v3 与洞察元数据、ZIP 三文件结构与派生表统计。
- 不支持版本文件拒绝且原库不变、删除后通过 JSON 合并导入恢复。
- 主动关闭 Service Worker 后再次访问网页，验证重启后仍能自动采集。

命令：

```bash
# 默认使用本机缓存的 Playwright Chromium 测试同一份通用构建
npm run test:e2e

# 指定浏览器可执行文件（例如换成 Edge）测试同一份通用构建
$env:BROWSER_EXECUTABLE = "C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"
npm run test:e2e
```

默认测试 `.output/chrome-mv3`；如需指定已解压的最终交付目录，可设置环境变量 `EXTENSION_PATH`（例如 `release/WebMemory`）。

> 新版品牌版 Google Chrome 出于安全策略可能忽略命令行 `--load-extension`，这是浏览器厂商限制，不代表扩展无法在开发者模式中手动加载。品牌 Chrome 可通过第 3 节的手动“加载已解压的扩展程序”安装；其 Manifest V3 与 Chromium/Edge 一致。

本仓库交付前实测结果：

- `npm run compile`：通过
- `npm test`：10 个测试文件、46 项测试全部通过
- `npm run release`：单次 MV3 构建、通用 ZIP 打包通过
- 同一个通用包在 Chromium 内核与真实 Microsoft Edge 上的 E2E 均全部通过，页面未捕获异常为 0

## 11. 项目目录结构

```text
entrypoints/          WXT 扩展入口（background.ts Service Worker、manager/ 管理页）
app/                  Vue 根组件、Hash Router、全局 UI 状态与 Toast
analysis/             标题/检索意图/停留时长特征、价值评分、主题聚类、推荐规则与简报生成
components/           公共组件（侧边栏、顶栏、历史列表、主题卡片、主题详情弹窗、洞察推荐卡、高亮、确认框等）
pages/                Dashboard、History、Search、Backup、Settings 五个页面
services/             业务服务层（历史、设置、洞察、浏览器导入、导出、导入）
database/             Dexie 实例、Schema 版本与仓储层（UI 不直接操作 Dexie）
collectors/           chrome.history 采集器、MV3 微任务实时队列与前台停留时长估算器
search/               MiniSearch 索引服务与关键词高亮算法
backup/               JSON 导出、ZIP 打包/读取、文件保存、SHA-256 与导入验证
types/                全项目共享 TypeScript 类型定义
utils/                URL/域名规则、日期格式化、跨上下文事件广播、格式化工具
styles/               Tailwind CSS 入口与统一组件类
tests/                Vitest 单元、集成、回滚与大数据量测试
scripts/              清理输出、E2E 测试、release 目录生成脚本
release/              唯一通用安装包：解压目录 WebMemory/、WebMemory-*.zip 与 SHA256SUMS.txt
docs/                 数据库、备份格式与 Edge 安装说明
```

## 12. 隐私承诺

- 所有记录、主题洞察、停留时长估算与设置默认只保存在浏览器本地 IndexedDB（`WebMemoryDB`）中。
- 不发送任何浏览记录到远程服务器，不加载第三方统计脚本，也不请求第三方 favicon 服务。
- 备份只写入用户主动选择的位置；导入只在用户确认预检信息后执行。
- 卸载扩展会删除扩展自身的 IndexedDB 数据，卸载前请先在 Backup 页导出 JSON 或 ZIP 备份。
