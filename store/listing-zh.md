# Edge 加载项商店提交信息（1.0.0，逐字段对照）

> ✅ **商店当前在审版本（2027-01-02 晚最新提审，与 GitHub `main` `7929b58` 一致）**：
> 1. 在审 `1.0.0` 包已替换为包含热点提量与暖色大卡、信息流持续续页、暖纸光晕 UI、`favicon` 本地图标（**9 项固定权限**）的最新沉淀版；`history, tabs, idle, storage, alarms, downloads, notifications, contextMenus, favicon` 9 条权限理由均已填写，`favicon` 理由已入后台。
> 2. GitHub Pages 线上隐私页 `https://xuhongda.github.io/webmemory/privacy.html` 已同步部署为 9 权限 + 五平台热点最新版。中英文详细描述均已改为「我的记忆 / My Memory」与「五平台热点」口径并保存为 Complete。
> 3. 项目进入沉淀期，近期不做大功能更新；商店与 GitHub Release `v1.0.0` 均已同步到该版本，后续非必要不再取消审核或换包。

> 提交入口：https://partner.microsoft.com/dashboard/microsoftedge/public/login
> 扩展 id（Product ID）：`9475b1e0-1f36-4f11-9687-703d5cd39bd2` · Store ID `0RDCK9P5T1CC` · CRX ID `cffechaonfdgnnenaemlhodcdookhinm`
> 后台地址：https://partner.microsoft.com/en-us/dashboard/microsoftedge/9475b1e0-1f36-4f11-9687-703d5cd39bd2/packages/dashboard
> 包文件：`release/WebMemory-1.0.0.zip`（459,751 字节，SHA-256 `0ce4b4af6262cc9978dc64828f6365dc38ebb040157ff7fb0f64eda5c6d935a7`，根目录含 manifest.json，与 GitHub Release `v1.0.0` 附件完全一致）
> 版本口径：仓库对外版本号统一为 **1.0.0**（`wxt.config.ts` / `package.json` / `package-lock.json` / README）。因商店首个版本从未正式发布，同版本号 `1.0.0` 允许直接替换包并提审。

> ✅ 2027-01-02：以新身份 `9475b1e0…` 提交最新包，后台状态 **In review**（约 7 个工作日），版本 1.0.0，类别 Productivity，可见性 Public，语言 Chinese (China) + English。
> ⚠️ 取消一个**从未发布过**的扩展的审核中提交后，旧产品身份会作废并生成全新 In draft 产品（本次由 `4207a467…` / CRX `pahaipina…` 变为上面这组新 id），且 **Privacy 与 Store listings 会被清空需重填**，Packages 里已上传的包保留。这次就是这么重填并提审的，下次别再随意 Cancel。

## 首个版本内含的改动（相对作废的旧 1.0.0 包）

- 「为你发现」把原「订阅来源」tab 并入「关注与订阅」：一个入口同时管理已订阅的源与页面，候选源收在添加框下的「看看推荐源」里，按当前兴趣画像挑 8 个，已订阅的自动标记。
- 兴趣画像（自定义兴趣 / 屏蔽 / 推荐偏好）从第三个 tab 收进「推荐内容」页底的折叠区，一级导航由三段变两段。
- 旧链接 `#/discover?tab=sources|preferences|feeds` 自动落到「关注与订阅」，已有书签不失效。
- 顺手修掉一处跨零点运行才会触发的单测假失败（今日简报计数），无功能变更。

## 语言与分类

| 字段 | 值 |
| --- | --- |
| 商店一览语言 | English、Chinese (China)（包内 `_locales` 为 en + zh_CN，两个语言都要填完才能发布） |
| 类别 | Productivity |
| 可见性 | Public |
| 市场 | 全部 241 个市场，并勾选「自动覆盖未来新增市场」 |

## 名称与简短说明（来自 manifest，只读，改需重新打包）

| 字段 | 值 |
| --- | --- |
| 扩展名称 | `__MSG_appName__` → WebMemory |
| 简短说明 | `__MSG_appDescription__`（中英文两个版本随浏览器语言切换） |
| default_locale | en |
| version | 1.0.0 |
| permissions（在审包） | `history, tabs, idle, storage, alarms, downloads, notifications, contextMenus, favicon`（共 9 项，与 `wxt.config.ts` 一致） |

## 英文详细描述（en-US）

WebMemory is a local-first browsing memory that also picks what you should read next — using nothing but your own reading attention.

WHAT MAKES IT DIFFERENT
• Recommendations built from your real reading, not platform signals — dwell time, revisits and reading depth decide what you care about, across every website you read, not just one platform.
• Hot topics from five major platforms — public hot lists from Zhihu, Weibo, Douyin, Bilibili and Xiaohongshu bring what people are talking about into your feed, with highlighted hot-rank cards and continuous loading as you scroll. Around 40% of a typical feed once your profile settles comes from public hot lists.
• Sources chosen on the fly — with no subscriptions yet, WebMemory picks a handful of public feeds (education, science, AI, programming, tech, business, humanities, design, travel) that match the topics you actually follow, and spreads them across different subjects so your first screen is never one site repeated.
• Every item explains itself — "from a site you read often, updated recently" or "you searched for this repeatedly". No black-box ranking.
• No account, no upload, no borrowed logins — it reads public RSS, never asks for your Bilibili / Xiaohongshu / Douyin session, and keeps your interest profile in the local database.
• Feedback that actually works — interested / not interested / save / track updates per item; "not interested" genuinely demotes that kind of content.

WHAT ELSE IT DOES
• My Memory home — see where your attention went and which threads are worth continuing, with a local full-text search capsule right below the page title (Ctrl/Cmd+K).
• Topic clustering — scattered visits grouped into topics, so repeated searches, shallow skims and deep reads are separated at a glance.
• Value scoring and intent picks — dwell time, revisits and reading depth decide what is worth continuing, and the things you searched for again and again but never resolved get surfaced on their own.
• Full-text search — instant local search over titles, domains and URLs; nothing is uploaded.
• History management — browse by time or topic, filter by domain, clean up local records without touching browser-native history.
• Track any page from the right-click menu — a single "Track this page" entry with conditional requests that only alert you on meaningful updates.
• Backup and restore — one-click ZIP backup with SHA-256 integrity checking and atomic restore, so a new laptop or reinstall does not wipe your memory.

PRIVACY
No account, no server, no external AI service. Your history and your interest profile never leave the device: they live in your local browser database and you can delete or export them at any time. WebMemory does not collect passwords, form entries or any personal identity information. Recording runs continuously once installed — there is no switch to turn recording off, only domain exclusions.

LANGUAGES
English and Simplified Chinese interface, following your browser language.

SUITABLE FOR
People who accumulate research trails, reading lists and "I read that somewhere" moments, and who would rather not hand their browsing history — or their interests — to a cloud service.

## 中文详细描述（zh-CN）

WebMemory 是一款纯本地运行的浏览记忆工具，用你自己的阅读兴趣挑出该看的内容——画像不出本机，也不借用你在任何平台的登录态。

凭什么不一样
• 推荐看的是你自己的阅读注意力：停留时长、回访次数、阅读深度，而不是你点了哪个赞。你在任何网站上的阅读都算数。
• 抖音、小红书、B站、知乎、微博五家热点入口：把大平台正在热议的内容带进你的发现流，热榜卡片单独醒目展示；画像确认后一屏约四成是热点，往下翻持续有新内容，读过的不再重复推。
• 来源按兴趣现场挑：还没有订阅源时，从二十多个公开源（教育、科学、AI、编程、科技、商业、人文、设计、旅行）里挑与你关心题材最接近的那几个；你换了关注方向，源也跟着换。
• 每一条都说得清理由：「来自你常看的站点，近期更新」「你反复搜索过这个主题」，不是黑箱排序。
• 不出设备、不登录平台：只读公开订阅源、公开热榜与你亲自打开过的平台内容页的公开分享信息，不索要你的 B 站／小红书／抖音账号、不携带登录态与 Cookie。
• 反馈真的生效：每条都可以「感兴趣 / 不感兴趣 / 收藏 / 跟踪更新」，「不感兴趣」会把那类内容压下去。

它还会做这些
• 我的记忆（首页）：一眼看清最近注意力花在哪、哪些线索值得接着研究，标题下方就是本地全文搜索主入口（Ctrl/Cmd+K）。
• 主题聚类：把零散的访问聚成主题，重复搜索、浅层扫读、深度阅读一目了然；反复搜索没解决的意图单独浮现。
• 全文搜索：对本地记录的标题、域名、URL 做即时本地搜索，不上传检索词。
• 历史管理：按时间或主题浏览、按域名筛选与清理本地记录（不影响浏览器原生历史）。
• 右键跟踪与关注更新：右键「跟踪此网页」自动定期检查变化，用条件请求比对差异，只提示重要更新；订阅源与常访站点自动关注。
• 完整备份与恢复：一键导出带 SHA-256 校验的 ZIP 备份并原子恢复，换电脑或重装浏览器不丢数据。

隐私：无账号、无服务器、不接外部 AI 接口。浏览记录与兴趣画像只保存在本机浏览器数据库中，随时可删除或导出；不采集账号密码或表单内容。安装后持续自动记录，不提供关闭记录开关，可通过排除域名限定范围。

界面语言：简体中文与英文，跟随浏览器语言自动切换。

适合长期积累资料、备课、写论文、做技术调研，又不想把浏览历史和兴趣交给云端的人。

## 搜索词（中英各 7 个）

- 英文（合计 14 个单词）：`browsing history` · `web memory` · `local first` · `topic clustering` · `history search` · `personalized feed` · `reading recommendations`
- 中文：`网页记忆` · `数据备份` · `浏览历史` · `本地搜索` · `主题聚类` · `热点推荐` · `订阅更新`

## 属性

| 字段 | 值 |
| --- | --- |
| 网站 | https://github.com/xuhongda/webmemory |
| 支持联系人 | https://github.com/xuhongda/webmemory/issues |
| 成人内容 | 否 |

## 隐私页

### 单一用途说明

记录并整理用户在浏览器中的访问历史，在本地生成主题聚类、记忆摘要、价值评分与意图推荐，并提供全文搜索、订阅更新提醒与备份恢复能力。

### 权限理由（下列 9 条已全部填入在审 1.0.0 包后台）

- **favicon**：仅在管理页列表与卡片中显示网站图标，读取浏览器本地缓存的 `/_favicon/` 图标资源，不请求任何第三方图标服务，也不向外部发送用户访问过的网址。

- history：读取浏览器当前仍保留的全部历史以生成本地访问记录与主题聚类，并支持增量同步；用户也可用排除域名限制记录范围。数据仅保存在本地，不上传。
- tabs：获取当前标签页地址与切换事件，用于实时记录访问并计算页面停留时长，作为价值评分与简报的依据。
- idle：检测用户空闲状态，空闲期间暂停停留计时，避免时长虚高。
- storage：在本地保存扩展设置与运行状态（如首次导入状态、同步时间、备份配置）。
- alarms：定时触发本地数据整理、简报刷新与关注页面检查，避免持续轮询。
- downloads：仅当用户主动点击「备份数据」时，把生成的 ZIP/JSON 备份文件保存到下载目录，不访问其他下载内容。
- notifications：当用户主动跟踪的页面出现重要更新时提示用户，以及右键跟踪结果的状态反馈；通知内容仅包含页面标题与本地生成的摘要。
- contextMenus：在网页右键菜单中提供唯一一个「跟踪此网页」入口，不添加其他菜单项，也不注入任何页面脚本。

### 远程代码

否。扩展不加载、不执行任何远程代码，全部脚本与资源随安装包分发。

### 数据使用

勾选：**Web history（浏览历史）** + **Website content（网站内容）**。

口径：访问历史仅在本机读取并保存于本地 IndexedDB，不上传、不传输、不与任何第三方共享。网站内容的读取分三种，都只发生在本地：①你主动订阅源或右键跟踪的页面，抓取后在本地比对生成变化摘要；②你亲自打开过的平台内容页（抖音／小红书／知乎／B站／微博），对同一地址再请求一次读公开分享元信息（标题、≤120 字简介、封面地址），不带登录态、不存正文、不转存图片，同址 30 天一次、间隔 1.5 秒、每日≤300 条、90 天未再出现自动删除；③按需读取公开入口（知乎热榜、微博热搜、抖音话题榜、B站热门、小红书发现页首屏，只取首屏不翻页）并存一份 30 分钟内即覆盖的快照，只含标题、链接、名次、作者昵称与封面地址，不含热度值、正文与图片文件。站内搜索关键词只在本地从搜索页地址解析，不产生额外网络请求，且不作为兴趣标签排序内容。用户可随时删除或通过卸载清除。

### 隐私政策 URL

https://xuhongda.github.io/webmemory/privacy.html

### 认证三项

全部勾选：不出售或转移用户数据、不将数据用于与单一用途无关的目的、不用于评估信用或借贷。

## 商店一览素材

| 素材 | 文件 | 规格 |
| --- | --- | --- |
| 商店图标（必需） | `store/logo-300.png` | 300×300，1:1 |
| 截图 1（首图：推荐流） | `store/screenshots/07-discover.png` | 1280×800 |
| 截图 2 | `store/screenshots/01-dashboard.png` | 1280×800 |
| 截图 3 | `store/screenshots/02-topics.png` | 1280×800 |
| 截图 4 | `store/screenshots/03-topic-detail.png` | 1280×800 |
| 截图 5 | `store/screenshots/04-search.png` | 1280×800 |
| 截图 6 | `store/screenshots/05-history.png` | 1280×800 |
| 备用（当前未用，商店只放 6 张） | `store/screenshots/06-backup.png` | 1280×800 |
| 大型促销磁贴（可选） | `store/promo-large-1400x560.png` | 1400×560 |
| 小型促销磁贴（可选） | `store/promo-small-440x280.png` | 440×280 |

> 中英两个语言页面的图标、截图、两张磁贴都可以用「Duplicate … for all languages」同步，之后只维护英文页再同步即可。
> 全部 7 张截图已统一用 `node scripts/capture-store-screenshots.mjs` 从当前构建产物 `.output/chrome-mv3` 重截（1280×800，暖纸光晕版界面）：脚本复制一份构建到临时目录、只把可选站点权限提为安装即授予以便无头抓取，正式包与源码的权限声明不变；再用临时 profile 写入 33 条示例历史并清空聚类缓存，让扩展自己算出主题聚合与推荐，逐页实拍。首图 `07-discover.png` 会先点「AI 与人工智能」筛掉随机时政/娱乐热榜，只保留技术族条目，再取景到带理由行的推荐卡。`WM_ONLY=discover` 可只重跑发现页，`--docs` 另出 docs/screenshots 多宽度图。

## 认证备注（Notes for certification）

选择「No, testers can access and test all functionality without any additional info」。该选项下备注框为只读（灰显），无需填写；扩展完全离线、无账号，测试者打开侧边栏即可看到基于本机历史的简报与主题，右键菜单项可在任意 http/https 页面直接验证。（页面提示「每次提交都必须有认证备注」是通用文案，选 No 时该项不再可填，实测仍可正常 Publish 并进入 In review。）

## 提交前后注意事项

1. **走通一次完整更新表单的顺序**（2027-01-02 实测）：总览页 `Update` → Packages 上传新 zip（校验 Status 变 Complete）→ Availability / Properties / Privacy / Store listings 四页内容会从上一版自动带入，只需确认 → 认证页选「No, testers can access…」→ Publish。
   - 若上一版仍在 **In review**，Publish 会报 `Your extension is in-review. Update cannot be published right now`；此时只能去概览页把仍在审核的那张卡片 `Cancel submission`（后台提示取消需 5–10 分钟生效）。**注意：未发布过的产品取消后旧 Product ID 作废并生成新身份，Privacy 与 Store listings 会被清空需重填（Duplicate 只同步图片不同步描述与搜索词）**，仅 Packages 里已上传的包保留。尽量在提审前一次确认好，避免 Cancel。
   - 「Duplicate … for all languages」只同步**图片**（图标、两张磁贴、截图），**不同步描述与搜索词**；英文一览必须单独填英文描述 + 7 个英文搜索词，否则状态停在 Incomplete，Publish 按钮不可用。7 个英文词：`browsing history / web memory / local first / topic clustering / history search / personalized feed / reading recommendations`。
2. 通过后商店页地址形如 `https://microsoftedge.microsoft.com/addons/detail/<id>`；未发布前后台「Extension identity → URL」显示 Will be available once the extension is published。
3. 后续更新：改 `wxt.config.ts` 与 `package.json`（顺带 `package-lock.json`）版本号 → `npm run release` → 按上面第 1 条走 → Publish，manifest 版本必须递增。
4. 新增权限必须同步在隐私页补一条理由，否则会被退回。当前在审 1.0.0 包权限为 9 项（含 `favicon`），后台理由与线上 GitHub Pages 隐私页均已同步。若未来通过「Update」走正常升级提审，Availability / Properties / Privacy / Store listings 会自动带入上一版内容；但 Properties 类别若显示 Empty 需补选 `Productivity` 保存一次才会解锁 `Publish`。
5. 「修改发布说明 / 描述」中的界面名称：新首页为「我的记忆」（英文对应 My Memory），不再叫「今日简报」主标题；功能详情以 `docs/design-principles.md` 和 `README.md` 最新功能一览为准。
