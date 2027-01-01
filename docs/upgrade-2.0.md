# WebMemory 2.0 体验升级与稳定性交付说明

## 1. 本轮核心目标

- 解决「按钮被精简得过度、页面只剩细线和文字链接、发现页缺少明确操作感」的问题：在保持清透冷白、干净明亮底色的前提下，重建清晰、好按、有层级区别的按钮与控件体系。
- 提供让用户安心的隐私安全感提示：去掉左下角与顶栏的「本地记录中」绿点提示，改为与整体风格一致的隐私承诺文案。
- 修复测试与真实使用中暴露出的推荐打分、权限手势、派生表并发读取与主题聚合直开加载问题。

## 2. 视觉与按钮设计说明

### 2.1 配色基调（清透冷白，不发黄不发灰）

- 页面背景：`#FAFBFD`
- 卡片与列表容器：`#FFFFFF`，1px `#E8EEF5` 细边框，圆角 12px，无重阴影
- 主文字 `#1E293B`、次文字 `#475569`、辅助说明 `#64748B`
- 品牌蓝 `#3B6EC9`（hover `#2F5CB0`），仅用于主按钮、选中态、图标强调与少量链接

### 2.2 按钮三级层级（便于用户一眼分清主次）

| 层级 | 样式类 | 视觉表现 | 典型位置 |
| --- | --- | --- | --- |
| 主按钮 | `.btn-primary` | 实心品牌蓝、白字、高 35px、圆角 8px | 刷新发现、授权并开启、去为你发现看看、执行搜索 |
| 次按钮 | `.btn-secondary` | 白底、清晰描边 `#D6E0EC`、深灰蓝文字 | 搜索更多、回到今日简报、重新分析、导入历史、调整兴趣、跟踪 |
| 柔和品牌按钮 | `.btn-soft` | 浅蓝底 `#EBF3FE`、品牌蓝字、无边框压迫感 | 卡片「阅读」、简报「主题详情」 |

### 2.3 控件形态升级

- **分段选择器（Segmented Control）**：用于「推荐内容 / 关注更新 / 订阅来源」子模块切换，以及「双栏 / 单栏」视图切换（带图标）。灰蓝底 `#EDF2F8` 轨道 + 选中项白色浮起块 + 数量角标，选中状态一目了然。
- **分类筛选胶囊**：白底描边胶囊带数量，选中项实心蓝，仅选中态使用彩色，避免彩色标签泛滥。
- **推荐卡片底部操作栏**：上方细分割线 `#EEF3F8`，左侧「有用」（带文字的小按钮）、「踩」（方形图标按钮）、「收藏 / 已收藏」（带星标与文字）、「跟踪」（白底描边带铃铛图标），右侧「阅读」（浅蓝柔和按钮 + 外链图标）。
- **来源管理列表**：白底圆角卡片承载来源行，启停改为药丸开关 + 状态文字，移除用轻量危险色文字按钮。
- **表单与下拉**：搜索更多面板中的来源下拉、排序下拉统一白底描边输入框样式。

### 2.4 隐私安全感提示（替代「本地记录中」）

- 侧栏底部去掉「本地记录中」绿点与顶栏右上角的状态圆点，消除「正在被记录」的干扰感。
- 侧栏底部采用与全局导航一致的细分隔线 `#E8EEF5` + 品牌蓝盾牌图标 + 单行不换行的 `不上传 · 无账号 · 本地优先`，下方浅灰小字 `数据仅存在本机，不会外泄`。
- 无绿胶囊、无折行孤字、无额外品牌绿，与冷白蓝界面自然融合。中英文案均已加入 `i18n/zh-CN.ts` 与 `i18n/en.ts`。

## 3. 关键缺陷与算法修复

1. **推荐相关性双门槛自相矛盾（`analysis/discoveryScoring.ts`）**
   - 原逻辑在通过 `passesRelevanceGate`（相关性 ≥ 0.14 或意图/域名加权达标）之后，还要求绝对分数 `score >= 30`。
   - 理论最低通过分为 `0.14 × 80 + 新鲜度上限 12 ≈ 23` 分；实测标题包含核心兴趣词 `memory` 的相关文章因画像被共享词稀释，余弦相关性 0.1954 达标，但总分仅 28 分被误杀，导致 `recommendations` 表为空。
   - 修正：将 RSS 绝对分数下限调整为 20（精确率继续由 `passesRelevanceGate` 把关），并新增回归单测覆盖「稀释画像下保留中等相关文章、排除无关烘焙文章」。
   - 保留「按源 feedId 保护」：某个订阅源刷新失败时不再误删该源上一轮已抓取的推荐。

2. **抓取权限申请手势丢失与按钮无反馈（`services/permissionService.ts`、`pages/DiscoverView.vue`）**
   - `requestCrawlPermissions` 原先在 `chrome.permissions.request` 前先 `await hasCrawlPermissions()`，跨 Chrome API IPC 任务偶发丢失点击手势，使原生授权弹窗挂起。
   - 修正为在用户点击同步调用栈内直接发起 `permissions.request`，保留 `permissions.contains` 每 400ms 轮询双保险与 30s 超时兜底。
   - 「授权并开启」按钮点击后立即进入 `enablingPermission` 加载态（显示「正在授权并筛选…」并禁用防重复点击），`finally` 复位。

3. **主题派生表并发读取空快照（`services/insightService.ts`）**
   - `getTopicBundles()` 原先在已有重建任务运行期间先读取 `listBundles`，可能拿到重建中途的空数组并因简报时间戳已新而直接返回。
   - 修正为先 `await this.rebuildInFlight`（若存在）再读取主题列表。

4. **历史「按主题聚合」直接打开或刷新后空白（`pages/HistoryView.vue`）**
   - `viewMode` 初始化即为 `'topic'` 时，切换 watch 不会触发，`onMounted` 也未调用 `loadTopics()`，导致从简报点「全部主题」或浏览器刷新 `#/history?mode=topic` 后主题列表一直为空。
   - 在 `onMounted` 中补充 `if (viewMode.value === 'topic') void loadTopics()`，并在 E2E 中加入「切到按主题聚合后重新加载页面仍显示主题卡片」的断言。

5. **E2E 测试稳定性（仅测试脚本 `scripts/e2e-extension.mjs`）**
   - 停留时长测试在模拟用户活跃（`chrome.idle`）之外，增加测试专用的窗口焦点 mock 与用完还原，避免 Windows 前台窗口锁拦截后台浏览器抢焦点导致的偶发超时（不改动产品采集逻辑）。
   - 清理掉每次必空等 15s 的 `已索引 0 条` 等待，避免无意义拉长测试窗口。

## 4. 改动文件清单（本轮直接修改）

- 样式与组件：`styles/main.css`（按钮体系与输入框描边，含 `.btn-soft`）、`components/SidebarNav.vue`、`components/TopBar.vue`、`components/DiscoverySection.vue`、`components/InsightCard.vue`、`components/DiscoverPreferences.vue`、`components/FollowingSection.vue`
- 页面：`pages/DiscoverView.vue`、`pages/DashboardView.vue`、`pages/HistoryView.vue`
- 服务与算法：`services/permissionService.ts`、`services/discoveryService.ts`、`services/insightService.ts`、`analysis/discoveryScoring.ts`
- 国际化与测试：`i18n/zh-CN.ts`、`i18n/en.ts`、`tests/upgrade2.test.ts`、`scripts/e2e-extension.mjs`

## 5. 测试与验收报告

- **类型检查**：`npm run compile`（`vue-tsc --noEmit`）通过，无类型错误。
- **单元测试**：`npm test` 18 个测试文件 **97 项测试全部通过**（含新增的相关性下限一致性回归测试与中英文案 key 对齐校验）。
- **有头真实浏览器 E2E**（`npm run test:e2e`，隔离 profile 加载未打包扩展）：
  - Playwright Chromium 145（headed）：全量 PASS，页面 JS 异常 0。
  - Microsoft Edge 159（headed，`BROWSER_EXECUTABLE` 指定）：全量 PASS，页面 JS 异常 0（含历史主题聚合直接刷新断言、RSS 自动识别、SSRF 防护、网页正文变更对比、权限授权、导入导出预检、Service Worker 重启续采）。
  - 说明：Chrome 159 正式版官方禁用 `--load-extension` 侧载，未用作 E2E 浏览器；无头模式下原生权限弹窗不会被自动确认，因此权限链路统一在有窗口模式验证。测试浏览器仅打开无外部网络的本地测试页与 SSRF 校验地址，日志中的 `ERR_CONNECTION_REFUSED` 来自自动发现探测无监听端口的候选源，属预期行为且不影响结果。
- **三种桌面分辨率实测截图（Edge 159，含真实主题与多分类推荐数据）**：
  - 1920×1080、1440×960、1280×800 下全部页面 `document.documentElement.scrollWidth <= window.innerWidth`，无横向溢出。
  - 截图目录：`docs/screenshots/`（`dashboard-*.png`、`discover-*.png`、`discover-sources-*.png`、`history-*.png`、`history-topics-*.png`、`search-1440.png`、`settings-*.png`）。

## 6. 安装包与加载方式

- 通用安装包（Chrome / Edge 通用 MV3）：`release/WebMemory-1.0.0.zip`
- 开发者模式直接加载目录：`release/WebMemory/`
- 校验值文件：`release/SHA256SUMS.txt`
- 与并行完成的 i18n（中/英文案）版本兼容：所有新按钮均使用 `t()` 文案 key 并保留原有 `data-*` 与 ARIA 属性。
