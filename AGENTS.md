# WebMemory 开发协作约定（AI 编程助手必读）

本文件适用于在本仓库工作的 AI 编程助手及并行会话。

## 1. UI 与交互改动

改任何页面布局、颜色/阴影/圆角、搜索入口、Tab 或推荐流结构前，**先完整阅读唯一权威源 [`docs/design-principles.md`](docs/design-principles.md)**（含禁区清单和改后自检表；本文不重复维护样式细则，防止两份文档漂移）。

涉及 DOM、按钮/输入框文案或 `data-*` 属性变化时，同步阅读并保住 `scripts/e2e-extension.mjs` 的断言（硬约束举例：侧栏 `nav a` 严格 3 个、设置只走右上角齿轮；搜索 input `aria-label="全局搜索"`、提交钮 `aria-label="搜索"` 且常驻 DOM；关键 `data-action` 钩子不改）。

## 2. 非显而易见的架构与数据契约

- **路由**：Hash Router 有效页面为 `#/dashboard`（标题「我的记忆」）、`#/history`、`#/discover`、`#/search`（标题「历史搜索」）、`#/settings`；`#/backup` 直接重定向到 `#/settings`，备份面板以 `<BackupView embedded />` 内嵌在设置页中。
- **数据库 Schema v6**：`database/db.ts` 有 13 张表（v6 新增 `pageExposures`、`feedAffinities`，并给 `recommendations` 加 `sourceType` 索引）。但 ZIP 备份的 `database-info.json` 固定只写 **11 项**表计数（`backup/zipBackup.ts`），且 `pageExposures` / `feedAffinities` 不参与备份导出/恢复。详情见 `docs/database-schema.md` 与 `docs/backup-format.md`。
- **权限**：固定权限 9 项（含 `favicon`，用于浏览器本地 `/_favicon/` 缓存显示站点图标，禁止换成第三方在线 favicon 服务）；可选主机权限 `http/https` 默认不授予。改权限必须同步 `docs/privacy.html`、`store/listing-zh.md` 与商店权限理由（商店当前在审的 1.0.0 包已同步为 9 权限包，详情见 `store/listing-zh.md` 顶部说明）。
- **排序参数**：所有推荐排序权重只写在 `analysis/rankingProfile.ts`，改完跑 `npm run eval` 并按 `docs/ranking-changelog.md` 流程落基线，不要在业务代码里散落常量。

## 3. 发布与并行安全纪律

- **默认只改本地**：未经用户在本轮明确要求，不 `git push`、不打商店 zip/release 包、不提交商店审核；`git commit` 也先征得同意。
- **并行会话安全**：改文件前重读最新内容做精准局部修改，不整文件覆盖或回退你没写过的改动；非本次引入的编译/测试报错注明归属，不擅自改并行会话的测试或业务逻辑。

## 4. 构建与测试命令（PowerShell 环境，不要用 `&&`）

```powershell
npm run compile                                  # vue-tsc --noEmit 类型检查
npm run build                                    # 构建到 .output/chrome-mv3
npm test                                         # vitest 全量单测
npx vitest run tests/<name>.test.ts               # 单跑一个测试文件
npm run eval                                     # 排序基线评测（仅跑 rankingBaseline）
$env:UPDATE_RANKING_BASELINE=1; npm run eval      # 有意改排序后更新基线快照
npm run test:e2e                                 # node scripts/e2e-extension.mjs（真实扩展持久上下文，非 playwright test runner）
npm run release                                  # 清理+构建+ZIP+解压目录+SHA256SUMS（只在准备发布时用）
```

视觉与交互效果必须用真实构建产物 `.output/chrome-mv3` 实测（截图 + `getComputedStyle` 核对计算样式），不要只看静态 HTML 预览下结论。
