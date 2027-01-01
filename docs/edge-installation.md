# Microsoft Edge 安装与使用说明

WebMemory 支持基于 Chromium 的 Microsoft Edge（Manifest V3）。Chrome 与 Edge 共用同一个通用安装包，本项目已在真实 Microsoft Edge 浏览器中通过端到端测试。

## 1. 准备安装文件

你可以任选一种方式准备包含 `manifest.json` 的目录：

### 方式一：直接使用项目自带的已解压目录

本仓库 `release/` 下已经生成好：

```text
D:\code\webmemory\release\WebMemory
```

这个目录内第一层就包含 `manifest.json`、`background.js`、`manager.html` 和图标文件，无需再解压。

### 方式二：解压 Edge ZIP 安装包

1. 找到通用安装包 `release/WebMemory-1.0.0.zip`（与 Chrome 使用的是同一个文件）。
2. 右键选择 **全部解压到…**，解压到一个长期保留的固定位置，例如：
   ```text
   D:\BrowserExtensions\WebMemory
   ```
3. 解压后检查 `D:\BrowserExtensions\WebMemory\manifest.json` 是否存在。如果是多套一层同名子目录，请选择实际包含 `manifest.json` 的那一层。

> Edge 加载解压缩扩展后，会直接从该磁盘目录读取扩展文件。**不要删除或移动该文件夹**，否则浏览器重启后扩展会失效。若需校验安装包完整性，可用 `Get-FileHash WebMemory-1.0.0.zip -Algorithm SHA256` 与 `release/SHA256SUMS.txt` 对照。

## 2. 在 Edge 中加载扩展

1. 打开 Microsoft Edge，在地址栏输入以下地址并回车：
   ```text
   edge://extensions
   ```
2. 在扩展管理页面找到 **开发人员模式（Developer mode）** 开关（通常在左侧栏底部或左下角），将它打开。
3. 打开后页面会出现 **加载解压缩的扩展（Load unpacked）** 按钮，点击它。
4. 在文件夹选择窗口中选中第 1 步准备好的包含 `manifest.json` 的目录，点击 **选择文件夹**。
5. 页面列表中出现 **WebMemory**，版本为 `1.0.0`，即表示安装成功。

## 3. 固定工具栏图标并打开管理页面

1. 点击 Edge 右上角拼图形状的 **扩展** 图标。
2. 在列表中找到 **WebMemory**，点击旁边的眼睛/固定图标，将其显示在工具栏。
3. 点击蓝色的 **W** 图标，即可在新标签页打开 WebMemory 管理界面。
4. 首次安装后：
   - 扩展默认开启自动浏览记录。
   - 后台会自动导入最近 90 天的浏览器历史（数据范围取决于 Edge 自身历史保留策略）。
   - 你也可以在 Dashboard 或 Settings 页面手动导入最近 7 天到 1 年或全部可用历史。

## 4. Edge 专属选项说明

### 在 InPrivate（隐私）窗口中运行

默认不需要开启。如果你希望 InPrivate 窗口中的网页也计入 WebMemory：

1. 打开 `edge://extensions`，找到 WebMemory。
2. 点击 **详细信息（Details）**。
3. 手动开启 **在 InPrivate 中允许（Allow in InPrivate）**。

请注意：即使扩展允许在 InPrivate 中运行，浏览记录也会写入本地数据库——请根据你自己的隐私需求决定是否开启。另外，Edge 本身的原生历史记录是否保留 InPrivate 访问由浏览器策略决定。

### 权限提示

安装或首次运行时，Edge 可能提示扩展需要“读取浏览历史记录”“管理你的下载内容”“读取当前标签页信息”“发送通知”等权限：`history` 用于自动采集与导入浏览器历史，`downloads` 用于导出备份，`tabs` 与 `idle` 用于估算前台停留时长，`notifications` 用于页面内容更新时推送系统通知。

WebMemory **安装时不会申请常驻访问所有网站的 `<all_urls>` 权限**，也不注入脚本。当你在「今日记忆简报」主动点击开启「外部内容推荐」或「添加页面跟踪」时，Edge 才会弹出可选主机权限（`http://` / `https://` 站点访问）申请；授权后扩展才能在后台 `fetch` 抓取公开 RSS、你确认的搜索结果页以及你跟踪的网页正文用于本地哈希与差异对比，抓取内容不会上传服务器。常规浏览记录与停留时长功能在未授权主机权限时照常运行。

## 5. 更新扩展

开发或获取新版安装包后：

1. 将新文件解压覆盖原来的扩展目录（或者解压到新目录并在扩展页移除旧项后重新加载新目录，覆盖原目录可保持同一个扩展 ID 与 IndexedDB 数据）。
2. 回到 `edge://extensions`，点击 WebMemory 卡片上的**重新加载（Reload）**图标。

> 若更换了加载路径并重新加载，浏览器可能分配新的扩展 ID。由于 IndexedDB 按扩展 ID 隔离，重载前先在新旧版本都能打开时导出一次 JSON 或 ZIP 备份最稳妥。

## 6. 卸载前的数据备份

卸载 Edge 扩展会清除该扩展在本地的 IndexedDB 数据库。卸载前务必：

1. 打开 WebMemory → **Backup**。
2. 导出 **JSON** 或 **ZIP 完整备份** 并妥善保存。
3. 再到 `edge://extensions` 移除扩展。重新安装后可通过 **数据导入与恢复** 恢复备份。

## 7. 发布到 Microsoft Edge Add-ons（可选）

如果希望所有用户无需开启开发者模式即可一键安装：

1. 使用 `release/WebMemory-1.0.0.zip` 在 [Microsoft Partner Center](https://partner.microsoft.com/) 的 Edge 扩展开发者控制台创建新扩展。
2. 上传 ZIP 包，填写商店描述、隐私政策和权限用途说明（重点说明 `history` 权限用于本地浏览记录管理、数据不出本机）。
3. 提交微软审核。审核通过后用户可直接从 Edge 加载项商店安装。

## 8. 常见问题

- **点击“加载解压缩的扩展”后提示找不到 manifest**：选择了外层解压目录，请改为选中直接包含 `manifest.json` 的子目录。
- **重启 Edge 后扩展消失或报错找不到文件**：解压目录被删除、移动或放在了会被清理的临时文件夹中。重新固定目录加载即可。
- **工具栏点击图标没反应**：管理页可能已经在某个标签页打开，检查浏览器标签页中的 `WebMemory - 浏览记忆管理` 页面。
- **看不到刚访问的网页**：确认 Settings 中“自动浏览记录”开关处于开启状态，且该网站不在“排除域名”中；部分浏览器内部页（如 `edge://`）不受 Chrome History API 支持，扩展不会记录这类地址。
- **今日记忆简报里没有推荐或停留时长**：停留时长需要在 Settings 中保持“前台停留时长估算”开启，并且页面处于前台活动状态超过数秒后切换标签页或窗口才会结算；推荐与主题在积累或导入一定数量浏览记录后会自动出现，也可在 Dashboard 点击“重新分析”。
