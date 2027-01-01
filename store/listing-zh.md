# Edge 加载项商店提交信息（1.1.0，逐字段对照）

> 提交入口：https://partner.microsoft.com/dashboard/microsoftedge/public/login
> 扩展 id：`324f751e-27e7-453c-a171-86aeab721083` · Store ID `0RDCKCS18N37` · CRX ID `memogbekhmgfmnnnafnenimaklmncjcc`
> 包文件：`release/WebMemory-1.1.0.zip`（354,324 字节，SHA-256 `299658f1b7c70331dd530e3798cdfd0288381329fdd76358b6c8f1b051aee5fb`，根目录含 manifest.json）
> 本次提交：2027-01-01，版本 1.1.0，状态 In review（官方口径 7 个工作日）

## 语言与分类

| 字段 | 值 |
| --- | --- |
| 商店一览语言 | English、Chinese (China)（包内 `_locales` 为 en + zh_CN，两个语言都需填完才能发布） |
| 类别 | Productivity |
| 可见性 | Public |
| 市场 | 全部 241 个市场，并勾选「自动覆盖未来新增市场」 |

## 名称与简短说明（来自 manifest，只读，改需重新打包）

| 字段 | 值 |
| --- | --- |
| 扩展名称 | `__MSG_appName__` → WebMemory |
| 简短说明 | `__MSG_appDescription__`（中英文两个版本随浏览器语言切换） |
| default_locale | en |

## 英文详细描述（en-US，已提交，1802 字符）

WebMemory is a local-first browsing memory manager. It quietly records the pages you visit, merges repeat visits, and turns scattered tabs into topics you can actually go back to — everything stays inside your own browser.

WHAT IT DOES
• Daily digest — one short paragraph telling you which topics your attention went to over the last day.
• Topic clustering — scattered visits grouped into topics, so repeated searches, shallow skims and deep reads are separated at a glance.
• Value scoring and intent picks — dwell time, revisits and reading depth decide what is worth continuing, and the things you searched for again and again but never resolved get surfaced on their own.
• Full-text search — instant search over the titles, domains and URLs of your local records.
• History management and export — browse by topic, clean up records, export a JSON copy whenever you want.
• Backup and restore — one-click ZIP backup with integrity checking and atomic restore, so a new laptop or a reinstall does not wipe your memory.
• Optional feeds and page tracking — subscribe to public RSS feeds and track pages you choose to follow; updates are compared locally and can notify you. These features run only after you grant site access, and nothing is fetched before that.

PRIVACY
No account, no server, no external AI service. Your history never leaves the device: it is stored in your local browser database and you can delete or export it at any time. WebMemory does not collect passwords, form entries or any personal identity information.

LANGUAGES
English and Simplified Chinese interface, following your browser language.

SUITABLE FOR
People who accumulate research trails, reading lists and "I read that somewhere" moments, and who would rather not hand their browsing history to a cloud service.

## 中文详细描述（zh-CN，已提交）

WebMemory 是一款纯本地运行的浏览记忆管理工具，帮你在不交出隐私的前提下，重新找回「我前几天到底看过什么」。

它会自动记录你访问过的网页，按 URL 合并重复访问，并在本机完成整理与分析：

• 今日记忆简报：用一段话告诉你，最近一天的注意力落在哪几个主题上。
• 主题聚类：把零散的访问聚成主题，重复搜索、浅层扫读、深度阅读一目了然。
• 价值评分与意图推荐：依据停留时长、回访次数与阅读深度挑出值得继续的线索；你反复搜索却始终没解决的意图会单独浮现。
• 全文搜索：对本地记录的标题、域名、URL 做即时搜索。
• 历史管理与导出：按主题浏览、清理记录，随时导出 JSON 明细。
• 完整备份与恢复：一键 ZIP 备份，导入时校验完整性并原子恢复，换电脑或重装都不丢数据。
• 可选的订阅与页面跟踪：订阅公开 RSS、跟踪你主动关注的页面，更新只在本地比对并可发送通知；这些功能只在你授权站点访问后运行，未授权前不抓取任何内容。

隐私：无账号、无服务器、不接外部 AI 接口。浏览记录只保存在本机浏览器数据库中，你随时可以删除或导出；扩展不采集账号密码、表单内容或任何身份信息。

界面语言：简体中文与英文，跟随浏览器语言自动切换。

适合长期积累研究线索、阅读清单，又不想把浏览记录交给云端的人使用。

## 搜索词（7 个，中英合一，共 14 个单词）

`browsing history` · `web memory` · `local first` · `topic clustering` · `history search` · `web history organizer` · `privacy`

## 属性

| 字段 | 值 |
| --- | --- |
| 网站 | https://github.com/xuhongda/webmemory |
| 支持联系人 | https://github.com/xuhongda/webmemory/issues |
| 成人内容 | 否 |

## 隐私页

### 单一用途说明

记录并整理用户在浏览器中的访问历史，在本地生成主题聚类、今日简报、价值评分与意图推荐，并提供全文搜索、订阅更新提醒与备份恢复能力。

### 权限理由（与 manifest 的 7 项权限一一对应）

- history：读取浏览器历史以生成本地访问记录与主题聚类。用户可在扩展内随时关闭记录，或限定导入的时间范围（7/30/90/180/365 天）。数据仅保存在本地，不上传。
- tabs：获取当前标签页地址与切换事件，用于实时记录访问并计算页面停留时长，作为价值评分与简报的依据。
- idle：检测用户空闲状态，空闲期间暂停停留计时，避免时长虚高。
- storage：在本地保存扩展设置与运行状态（如记录开关、导入范围、备份配置）。
- alarms：定时触发本地数据整理、简报刷新与订阅更新检查，避免持续轮询。
- downloads：仅当用户主动点击「备份数据」时，把生成的 ZIP/JSON 备份文件保存到下载目录，不访问其他下载内容。
- notifications：当用户主动跟踪的页面出现更新时，在系统通知中心提示用户；通知内容仅包含页面标题与本地生成的摘要。

### 远程代码

否。扩展不加载、不执行任何远程代码，全部脚本与资源随安装包分发。

### 数据使用

勾选：**Web history（浏览历史）** + **Website content（网站内容）**。

口径：访问历史仅在本机读取并保存于本地 IndexedDB，不上传、不传输、不与任何第三方共享；网站内容仅在用户主动订阅源或跟踪页面后于本地比对使用。用户可随时删除或通过卸载清除。

### 隐私政策 URL

https://xuhongda.github.io/webmemory/privacy.html

### 认证三项

全部勾选：不出售或转移用户数据、不将数据用于与单一用途无关的目的、不用于评估信用或借贷。

## 商店一览素材

| 素材 | 文件 | 规格 |
| --- | --- | --- |
| 商店图标（必需） | `store/logo-300.png` | 300×300，1:1 |
| 截图 1 | `store/screenshots/01-dashboard.png` | 1280×800 |
| 截图 2 | `store/screenshots/02-topics.png` | 1280×800 |
| 截图 3 | `store/screenshots/03-topic-detail.png` | 1280×800 |
| 截图 4 | `store/screenshots/04-search.png` | 1280×800 |
| 截图 5 | `store/screenshots/05-history.png` | 1280×800 |
| 截图 6 | `store/screenshots/06-backup.png` | 1280×800 |
| 大型促销磁贴（可选） | `store/promo-large-1400x560.png` | 1400×560 |
| 小型促销磁贴（可选） | `store/promo-small-440x280.png` | 440×280 |

> 中英两个语言页面的图标、6 张截图、两张磁贴均通过「Duplicate … for all languages」同步，提交后只需维护英文页再同步。

## 认证备注（Notes for certification）

选择「No, testers can access and test all functionality without any additional info」。该选项下备注框为只读，无需填写；扩展完全离线、无账号，测试者打开侧边栏即可看到基于本机历史的简报与主题。

## 提交前后注意事项

1. **改包必须先在总览页 `Cancel submission`**，取消会清空当前提交里的商店一览（描述、图标、截图、搜索词），需要重新填写；同时 7 个工作日的审核队列会重新计时。
2. 通过后商店页地址形如 `https://microsoftedge.microsoft.com/addons/detail/<id>`；未发布前后台「Extension identity → URL」显示 Will be available once the extension is published。
3. 后续更新：改 `wxt.config.ts` 与 `package.json` 版本号 → `npm run release` → 在「包」页 Replace 上传新 zip → 补充一览 → Publish，manifest 版本必须递增。
