# Edge 加载项商店提交信息（1.0.0，逐字段对照）

> ⚠️ **本文同时记录「已提审的 1.0.0 包状态」与「本地最新工作区差异」，两者不要混用（2027-01-02 晚核对）**：
> 1. **商店当前状态以历史提审记录为准**：在审的 1.0.0 包为 8 项固定权限、旧 SHA-256（见下方记录）。本地工作区此后重新执行过构建，`release/WebMemory-1.0.0.zip` 的字节数与 SHA 已与在审包不同；下一次提审请以 `npm run release` 后 `SHA256SUMS.txt` 的新值替换。
> 2. **本地工作区代码已超前于在审包**：
>    - `wxt.config.ts` 固定权限已新增 **`favicon`**（共 **9 项**），原因是站点图标改用浏览器本地 `/_favicon/` 缓存显示。**下次提审前必须**在后台 Privacy 权限理由里补 `favicon`（见下文补充模板），并先把更新后的 `docs/privacy.html` 同步发布到 `https://xuhongda.github.io/webmemory/privacy.html`（线上隐私页需与本仓库同步，不能还是 8 权限版本）。
>    - UI 已按 [`docs/design-principles.md`](../docs/design-principles.md) 改版：侧栏仅「我的记忆 / 历史记录 / 为你发现」3 项（设置只走右上角齿轮，备份与恢复内嵌在系统设置里，`#/backup` 自动重定向到 `#/settings`）；首页标题改为「我的记忆」并在主卡上方放 44px 主搜索胶囊；其余页右上角为简洁两段式灰搜索胶囊；卡片悬停为内嵌阴影。
>    - 下表 `store/screenshots/*.png` 截图是旧界面所截，README 与描述里提到的「今日简报 / Daily digest」在新界面叫「我的记忆」；**下次提审前需用 `scripts/capture-screenshots.mjs` 重截商店图并复核文案**，避免审核员看到的界面与截图/描述不一致。
> 3. 本地当前**不主动推送或重提商店**，待本轮 UI 与并行热榜改动统一收口验证后再提交新版本（manifest 版本号须递增）。

> 提交入口：https://partner.microsoft.com/dashboard/microsoftedge/public/login
> 扩展 id：`4207a467-ada9-45ff-971e-4506ccaebf63` · Store ID `0RDCKCHQ3JXT` · CRX ID `pahaipinaheepkpeenpgnogkhiiehppc`
> 后台地址：https://partner.microsoft.com/en-us/dashboard/microsoftedge/4207a467-ada9-45ff-971e-4506ccaebf63/packages/dashboard
> 包文件：`release/WebMemory-1.0.0.zip`（391,580 字节，SHA-256 `a57bbe88fad9fa169d4a284f943a515a14df1839c034b1d368384155ac848584`，根目录含 manifest.json）
> 版本口径：仓库对外版本号统一为 **1.0.0**（`wxt.config.ts` / `package.json` / `package-lock.json` / README），定位为第一个可见版本；本次是「合并订阅来源 tab」后的第一版 1.0.0，与上一轮作废的 1.0.0 包内容和指纹都不同。

> ✅ 2027-01-02：以本包提交，后台状态 **In review**（约 7 个工作日），版本 1.0.0，可见性 Public，语言 Chinese (China) + English。
> ⚠️ 取消一个**从未发布过**的扩展的审核中提交后，旧产品身份（`324f751e…`）会不可访问，后台只剩一个 In draft 的新身份产品（即上面这组新 id），四页信息与两个语言一览都要从零重填。这次就是这么重填并提审的，下次别再随意 Cancel。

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
| permissions（在审包） | `history, tabs, idle, storage, alarms, downloads, notifications, contextMenus`（本地工作区已追加 `favicon`，下次提审时 manifest 与权限理由同步更新） |

## 英文详细描述（en-US）

WebMemory is a local-first browsing memory that also picks what you should read next — using nothing but your own reading attention.

WHAT MAKES IT DIFFERENT
• Recommendations built from your real reading, not platform signals — dwell time, revisits and reading depth decide what you care about, across every website you read, not just one platform.
• Sources chosen on the fly — with no subscriptions yet, WebMemory picks a handful of public feeds (education, science, AI, programming, tech, business, humanities, design, travel) that match the topics you actually follow, and spreads them across different subjects so your first screen is never one site repeated.
• Every item explains itself — "from a site you read often, updated recently" or "you searched for this repeatedly". No black-box ranking.
• No account, no upload, no borrowed logins — it reads public RSS, never asks for your Bilibili / Xiaohongshu / X session, and keeps your interest profile in the local database.
• Feedback that actually works — interested / not interested / save / track updates per item; "not interested" genuinely demotes that kind of content.

WHAT ELSE IT DOES
• Daily digest — one short paragraph telling you which topics your attention went to over the last day.
• Topic clustering — scattered visits grouped into topics, so repeated searches, shallow skims and deep reads are separated at a glance.
• Value scoring and intent picks — dwell time, revisits and reading depth decide what is worth continuing, and the things you searched for again and again but never resolved get surfaced on their own.
• Full-text search — instant search over the titles, domains and URLs of your local records.
• History management and export — browse by topic, clean up records, export a JSON copy whenever you want.
• Backup and restore — one-click ZIP backup with integrity checking and atomic restore, so a new laptop or a reinstall does not wipe your memory.
• Track any page from the right-click menu — a single "Track this page" entry on any web page; the record is saved immediately, the baseline snapshot is fetched in the background, and later checks use conditional requests so an unchanged page costs no download.

PRIVACY
No account, no server, no external AI service. Your history and your interest profile never leave the device: they live in your local browser database and you can delete or export them at any time. WebMemory does not collect passwords, form entries or any personal identity information. Recording runs continuously once installed — there is no switch to turn it off, only domain exclusions.

LANGUAGES
English and Simplified Chinese interface, following your browser language.

SUITABLE FOR
People who accumulate research trails, reading lists and "I read that somewhere" moments, and who would rather not hand their browsing history — or their interests — to a cloud service.

## 中文详细描述（zh-CN）

WebMemory 是一款纯本地运行的浏览记忆工具，而且它还会用你自己的阅读兴趣，挑出你该看的内容——画像不上传，也不借用你在任何平台的登录态。

凭什么不一样
• 推荐看的是你自己的阅读注意力：停留时长、回访次数、阅读深度，而不是你点了哪个赞。你在任何网站上的阅读都算数，不限于某一个平台。
• 来源按兴趣现场挑：还没有订阅源时，从二十多个公开源（教育、科学、AI、编程、科技、商业、人文、设计、旅行）里挑与你关心题材最接近的那几个，题材互不重复，首屏不会被同一家灌满；你换了关注方向，源也跟着换。
• 每一条都说得清理由：「来自你常看的站点，近期更新」「你反复搜索过这个主题」，不是黑箱排序。
• 不出设备、不登录平台：只读公开订阅源、公开热榜与你亲自打开过的平台内容页的公开分享信息，不索要你的 B 站／小红书／抖音账号、不携带登录态与 Cookie，兴趣画像只存在本机数据库。
• 反馈真的生效：每条都可以「感兴趣 / 不感兴趣 / 收藏 / 跟踪更新」，「不感兴趣」会把它那类内容压下去。

它还会做这些
• 今日记忆简报：用一段话告诉你，最近一天的注意力落在哪几个主题上。
• 主题聚类：把零散的访问聚成主题，重复搜索、浅层扫读、深度阅读一目了然。
• 价值评分与意图推荐：依据停留时长、回访次数与阅读深度挑出值得继续的线索；你反复搜索却始终没解决的意图会单独浮现。
• 全文搜索：对本地记录的标题、域名、URL 做即时搜索。
• 历史管理与导出：按主题浏览、清理记录，随时导出 JSON 明细。
• 完整备份与恢复：一键 ZIP 备份，导入时校验完整性并原子恢复，换电脑或重装都不丢数据。
• 右键跟踪任意网页：任意网页的右键菜单里只有一个「跟踪此网页」入口；点一下立即保存记录，基准快照在后台异步抓取，之后的检查走条件请求，页面没变就不下载正文。

隐私：无账号、无服务器、不接外部 AI 接口。浏览记录与兴趣画像只保存在本机浏览器数据库中，你随时可以删除或导出；扩展不采集账号密码、表单内容或任何身份信息。安装后持续记录，不提供关闭开关，只能用排除域名限制范围。

界面语言：简体中文与英文，跟随浏览器语言自动切换。

适合长期积累研究线索、阅读清单，又不想把浏览记录和兴趣交给云端的人使用。

## 搜索词（7 个，中英各自一套，共 14 个单词）

`browsing history` · `web memory` · `local first` · `topic clustering` · `history search` · `personalized feed` · `reading recommendations`

## 属性

| 字段 | 值 |
| --- | --- |
| 网站 | https://github.com/xuhongda/webmemory |
| 支持联系人 | https://github.com/xuhongda/webmemory/issues |
| 成人内容 | 否 |

## 隐私页

### 单一用途说明

记录并整理用户在浏览器中的访问历史，在本地生成主题聚类、今日简报、价值评分与意图推荐，并提供全文搜索、右键跟踪页面更新与备份恢复能力。

### 权限理由（下列 8 条对应在审的 1.0.0 包；下次提审需再加 `favicon` 一条）

- **favicon（下次提审补充模板）**：`favicon`：仅在管理页列表与卡片中显示网站图标，读取浏览器本地缓存的 `/_favicon/` 图标资源，不请求任何第三方图标服务，也不向外部发送用户访问过的网址。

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
> 首图用 `07-discover.png`（推荐流，能看清「契合你主动添加的兴趣」的理由行）。这张由 `node scripts/capture-screenshots.mjs` 从真实构建里抓取：临时把可选站点权限提为安装即授予以便无头抓取，正式包与源码的权限声明不变。本版合并 tab 后已重截（1280×800，两段导航）；其余 6 张为旧界面，暂可沿用，改版后用同一脚本重截（`--all` 会一并抓简报页，`--docs-set` 输出 docs/screenshots 的多宽度图）。

## 认证备注（Notes for certification）

选择「No, testers can access and test all functionality without any additional info」。该选项下备注框为只读（灰显），无需填写；扩展完全离线、无账号，测试者打开侧边栏即可看到基于本机历史的简报与主题，右键菜单项可在任意 http/https 页面直接验证。（页面提示「每次提交都必须有认证备注」是通用文案，选 No 时该项不再可填，实测仍可正常 Publish 并进入 In review。）

## 提交前后注意事项

1. **走通一次完整更新表单的顺序**（2027-01-02 实测）：总览页 `Update` → Packages 上传新 zip（校验 Status 变 Complete）→ Availability / Properties / Privacy / Store listings 四页内容会从上一版自动带入，只需确认 → 认证页选「No, testers can access…」→ Publish。
   - 若上一版仍在 **In review**，Publish 会报 `Your extension is in-review. Update cannot be published right now`；此时先去概览页把仍在审核的那张卡片 `Cancel submission`（后台提示取消需 5–10 分钟生效），生效后回来点 Publish 即可，**草稿里的商店一览与截图不会被清空**，不必重填。
   - 「Duplicate … for all languages」只同步**图片**（图标、两张磁贴、截图），**不同步描述与搜索词**；英文一览必须单独填英文描述 + 7 个英文搜索词，否则状态停在 Incomplete，Publish 按钮不可用。7 个英文词：`browsing history / web memory / local first / topic clustering / history search / personalized feed / reading recommendations`。
2. 通过后商店页地址形如 `https://microsoftedge.microsoft.com/addons/detail/<id>`；未发布前后台「Extension identity → URL」显示 Will be available once the extension is published。
3. 后续更新：改 `wxt.config.ts` 与 `package.json`（顺带 `package-lock.json`）版本号 → `npm run release` → 按上面第 1 条走 → Publish，manifest 版本必须递增。
4. 新增权限必须同步在隐私页补一条理由，否则会被退回。在审 1.0.0 包权限为 `history, tabs, idle, storage, alarms, downloads, notifications, contextMenus`；本地工作区 `wxt.config.ts` 已新增 `favicon`（共 9 项），下版提审前务必将 `favicon` 理由补入后台并更新 GitHub Pages 隐私页。
5. 「修改发布说明 / 描述」中的界面名称：新首页为「我的记忆」（英文对应 My Memory），不再叫「今日简报」主标题；功能详情以 `docs/design-principles.md` 和 `README.md` 最新功能一览为准。
