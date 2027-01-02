# 数据导入与导出说明

WebMemory 支持 **JSON 数据导出**、**ZIP 完整备份导出** 以及 **JSON / ZIP 导入与恢复**。全部处理都在浏览器本地完成。

## 1. 导出方式

打开右上角 **设置**，在 **备份与恢复** 中操作：

- 点击 **导出 JSON**：生成 `WebMemory_backup_YYYY-MM-DD_HH-mm-ss.json`。
- 点击 **导出 ZIP 完整备份**：生成 `WebMemory_backup_YYYY-MM-DD_HH-mm-ss.zip`。
- 若浏览器支持 File System Access API（Chrome、Edge 桌面版均支持），点击按钮后会**立即**弹出系统“另存为”窗口让你选择文件夹和文件名。文件选择器在重耗时序列化之前调用，避免浏览器“用户手势已过期”限制。
- 若环境不支持文件保存句柄 API，则自动回退调用 `chrome.downloads.download({ filename, saveAs: true })` 弹出下载另存为窗口。
- 导出过程中显示阶段与百分比进度；用户取消保存会提示“已取消”，不会报错；读写失败会显示错误消息且不产生损坏的半成品目标句柄。

导出的记录按 `lastVisitTime` 倒序排列。

## 2. JSON 格式

格式版本 `formatVersion` 固定为 `1`，顶层结构：

```json
{
  "app": "WebMemory",
  "formatVersion": 1,
  "exportedAt": "2026-12-31T10:30:00.000Z",
  "exportedAtTimestamp": 1798713000000,
  "recordCount": 2,
  "schemaVersion": 6,
  "insights": {
    "topicMeta": [
      {
        "key": "milvus-vector-index",
        "keywords": ["milvus", "向量", "索引"],
        "title": "我的向量库调研",
        "isCustomTitle": true,
        "goalNote": "比较索引内存占用",
        "status": "paused"
      }
    ],
    "urlFeedback": {
      "https://example.com/page": "up"
    },
    "dismissedTopicKeys": ["old-topic"]
  },
  "discover": {
    "favorites": [
      {
        "externalId": "ext_ab12cd34_33",
        "url": "https://example.com/article",
        "title": "值得收藏的文章",
        "summary": "文章摘要",
        "sourceTitle": "示例订阅源",
        "sourceDomain": "example.com",
        "publishedAt": 1798710000000,
        "sourceType": "rss",
        "matchedTopicTitle": "向量数据库",
        "savedAt": 1798713000000
      }
    ],
    "feeds": [
      {
        "url": "https://example.com/feed.xml",
        "siteUrl": "https://example.com",
        "title": "示例订阅源",
        "domain": "example.com",
        "sourceType": "custom",
        "enabled": true,
        "lastFetchedAt": 1798712900000,
        "lastStatus": "ok",
        "itemCount": 12,
        "intervalMinutes": 60,
        "createdAt": 1798712000000,
        "updatedAt": 1798712900000
      }
    ],
    "trackedPages": [
      {
        "url": "https://example.com/changelog",
        "title": "更新日志",
        "domain": "example.com",
        "intervalMinutes": 60,
        "enabled": true,
        "lastCheckedAt": 1798712900000,
        "nextCheckAt": 1798716500000,
        "lastContentHash": "…",
        "lastContentText": "清洗后的正文…",
        "lastStatus": "ok",
        "httpEtag": "\"v2\"",
        "httpLastModified": "Wed, 01 Jan 2026 00:00:00 GMT",
        "changeCount": 2,
        "createdAt": 1798712000000,
        "updatedAt": 1798712900000
      }
    ]
  },
  "records": [
    {
      "id": 1,
      "url": "https://example.com/page",
      "title": "Example Page",
      "domain": "example.com",
      "firstVisitTime": 1798712000000,
      "lastVisitTime": 1798712900000,
      "visitCount": 3,
      "totalDwellMs": 125000,
      "activeDays": 2,
      "lastDwellDay": "2026-12-31",
      "createdAt": 1798712000000,
      "updatedAt": 1798712900000
    }
  ]
}
```

元数据含义：

| 字段 | 含义 |
| --- | --- |
| `app` | 固定字符串 `"WebMemory"`，用于识别本扩展备份 |
| `formatVersion` | 备份格式版本，当前为 `1` |
| `exportedAt` | ISO 8601 导出时间 |
| `exportedAtTimestamp` | Unix 毫秒导出时间戳 |
| `recordCount` | 导出记录条数，必须与 `records.length` 一致 |
| `schemaVersion` | 导出时数据库 Schema 版本，当前为 `6`（导入时允许 `<= 6` 的任意正整数版本，更高版本拒绝并提示升级扩展） |
| `insights` | 可选：洞察元数据（自定义主题标题/研究目标/状态、页面反馈、已屏蔽主题 key），旧备份可省略 |
| `discover` | 可选：发现与关注数据（`favorites` 收藏、`feeds` 订阅源、`trackedPages` 关注页面，不含内部自增 `id`），旧备份可省略；仅包含导出时的本地数据，不包含推荐缓存、页面更新记录与正文快照 |
| `records` | 完整 HistoryRecord 数组（Schema v3 起含可选的 `totalDwellMs`、`activeDays`、`lastDwellDay`） |

导出序列化采用分片拼接成 `Blob`，避免拼接一个超大字符串副本；`insights` 与 `discover` 块在 `records` 之前直接写入 JSON 开头，不额外复制记录数组。仅含 `discover`（`recordCount: 0`）或 `insights` 的备份同样可以预检并通过合并导入恢复。

## 3. ZIP 完整备份结构

ZIP 根目录包含三个文件：

| 文件名 | 内容 |
| --- | --- |
| `data.json` | 与上面完全相同的完整 JSON 备份文本 |
| `manifest.json` | 备份清单 |
| `database-info.json` | 数据库及数据表信息 |

### `manifest.json` 示例

```json
{
  "app": "WebMemory",
  "backupVersion": 1,
  "createdAt": "2026-12-31T10:30:00.000Z",
  "databaseName": "WebMemoryDB",
  "databaseSchemaVersion": 5,
  "dexieVersion": "4.4.7",
  "fileName": "WebMemory_backup_2026-12-31_18-30-00.zip",
  "recordCount": 2,
  "totalVisits": 5,
  "dataSha256": "<64 位十六进制 SHA-256>",
  "files": {
    "data": "data.json",
    "databaseInfo": "database-info.json"
  }
}
```

### `database-info.json` 示例

```json
{
  "databaseName": "WebMemoryDB",
  "schemaVersion": 6,
  "tables": {
    "history": { "count": 2 },
    "settings": { "count": 9 },
    "topics": { "count": 3 },
    "topicPages": { "count": 8 },
    "digests": { "count": 1 },
    "feeds": { "count": 1 },
    "recommendations": { "count": 12 },
    "trackedPages": { "count": 1 },
    "pageUpdates": { "count": 2 },
    "favorites": { "count": 1 },
    "pageSnapshots": { "count": 4 }
  },
  "exportedAt": "2026-12-31T10:30:00.000Z",
  "checksumAlgorithm": "SHA-256",
  "dataChecksum": "<与 manifest.dataSha256 相同的 SHA-256>"
}
```

`dataSha256` 的计算对象是 ZIP 中解压后得到的 **原始 `data.json` UTF-8 文本字节**（使用 `TextEncoder` 编码后通过 Web Crypto `crypto.subtle.digest('SHA-256')` 计算）。因为校验的是精确原始文本而非重新序列化后的对象，空格或字段顺序变化也能被检测到。

> 注意：`database-info.json` 的 `tables` 固定记录上述 **11 项**表计数（`history`、`settings` 加 9 张派生/业务表），与 `zipBackup.ts` 的固定字段一致。Schema v6 新增的 `pageExposures`（本地平台曝光）与 `feedAffinities`（题材家族亲和度）只保存在本机参与画像计算，**不写入备份、不随备份恢复**；推荐条目本体属可重建缓存也不导出，仅导出 `discover.favorites` 收藏。

## 4. 导入预检与验证规则

选择或拖入 `.json` / `.zip` 文件后，扩展只读取文件并在内存中做预检，**不会立即修改数据库**。预检内容包括：

1. **文件大小与类型**
   - 文件非空，最大 **512 MB**。
   - 支持 `.json` 和 `.zip`（ZIP 同时检查文件头魔数，避免仅靠扩展名伪装）。
2. **ZIP 解压与防炸弹检查**
   - 只读取 `manifest.json` 和清单指定的数据文件，不提取到本地文件系统，天然免疫 Zip Slip 路径穿越。
   - 清单中的数据文件名必须匹配安全文件名（字母、数字、`.`、`_`、`-` 且以 `.json` 结尾），禁止 `../`。
   - 任一 ZIP 条目解压后大小不能超过 512 MB。
3. **格式与版本**
   - 根节点必须是普通对象且 `app === "WebMemory"`。
   - `formatVersion` 必须为 `1`；不支持的未来版本直接拒绝。
   - `schemaVersion` 必须是正整数，且不能高于当前扩展支持的最高 Schema 版本（当前为 `6`）；更高版本会提示先升级扩展。
   - ZIP 清单的 `backupVersion` 必须为 `1`，`databaseSchemaVersion` 也不能高于当前 Schema。
4. **完整性校验**
   - `recordCount` 必须等于 `records.length`（ZIP 同时核对清单与数据文件中的声明记录数）。
   - 若 ZIP 清单存在 `dataSha256`，重新计算并与清单比对；不一致时以“SHA-256 不匹配，文件可能损坏或被修改”拒绝导入。
   - 单条记录必须具有有效的 `http://` 或 `https://` URL 和正数 `lastVisitTime`；无效行计入 `invalidRecordCount` 并在用户确认后跳过。如果文件中所有非空记录都无效，则整个文件拒绝导入。
   - 停留时长字段做范围清洗：`totalDwellMs` 仅保留正有限数并取整，`activeDays` 仅保留 `>= 1` 的有限数并取整，`lastDwellDay` 仅保留 `YYYY-MM-DD` 格式字符串；非法值会被忽略而不是导致整份备份失败。
   - `insights` 块按字段逐一校验并清洗：`topicMeta` 仅保留带非空 `key` 的条目（`status` 非 `paused`/`archived` 时回退 `active`，字符串字段做长度截断），`urlFeedback` 仅保留 `'up'` / `'down'`，`dismissedTopicKeys` 去重；全部为空时视为未携带洞察元数据。
   - `discover` 块按字段逐一校验并清洗（上限：收藏 **5,000** 条、订阅源 **1,000** 个、关注页面 **2,000** 个，超出部分丢弃）：
     - URL 必须通过公网 `http/https` 安全校验（`utils/urlSafety.ts`），内网/回环/云元数据等不安全地址直接丢弃；收藏按 `externalId`、订阅源与关注页面按 `url` 去重，非法或重复项跳过而不是导致整份备份失败。
     - 收藏：`title` 为空回退 URL，`sourceTitle` / `sourceDomain` 为空回退域名，`sourceType` 为 `'rss' | 'search' | 'hot' | 'local'` 四值之一时保留（其余回退 `'rss'`），`hotRank` 仅在 `1–999` 整数时保留，`savedAt` 非正数回退当前时间。
     - 订阅源：`siteUrl` 非公网地址回退订阅源 `origin`，`title` 为空回退域名，`intervalMinutes` 限制在 5–10080（缺省 60），`lastStatus` 仅接受 `ok`/`error`（否则 `never`），`enabled` 显式 `false` 才关闭，时间戳缺失回退当前时间或 `createdAt`。`scheduleMode` 仅接受 `auto`/`manual`，`effectiveIntervalMinutes`、`failureCount`、`unchangedCheckCount`、`recentChangeCount`、`recentWindowStartAt`、`lastNewItemAt` 为可选调度状态；非法或缺失时按自动模式和当前间隔重建。
     - 关注页面：`intervalMinutes` 限制在 5–10080（缺省 60），`lastContentText` 截断至 30,000 字符，`nextCheckAt` 非正数回退 `now + effectiveIntervalMinutes` 或 `intervalMinutes`，`title` 为空回退 URL，`lastStatus` 仅接受 `ok`/`error`（否则 `never`）。`scheduleMode`、`effectiveIntervalMinutes`、`failureCount`、`unchangedCheckCount`、`recentChangeCount`、`recentWindowStartAt` 为可选调度状态；非法或缺失时按自动模式和当前间隔重建。
   - 单次导入最多 **2,000,000** 条原始记录。
5. **预检展示信息**
   - 文件名与格式（JSON / ZIP）、导出时间、Schema 版本和格式版本。
   - 原始记录数、文件内去重后的有效记录数、重复跳过数、无效跳过数。
   - 当前本地数据库中已存在的重叠 URL 数量。
   - 记录时间范围和去重后累计访问次数。
   - 若备份携带 `discover`，额外展示收藏、订阅源、关注页面数量，并说明导入时按合并方式补齐、不会删除当前已有项。

## 5. 去重与合并规则

URL 是唯一业务键（对应数据库唯一索引 `url`）。文件内重复的 URL 会先合并为一条：

- `firstVisitTime`：取两者较小值。
- `lastVisitTime`：取两者较大值。
- `visitCount`：取两者较大值（避免重叠备份多次合并时把访问次数重复加爆）。
- `totalDwellMs`：取两者较大值。
- `activeDays`：取两者较大值。
- `lastDwellDay`：取两者中较晚的日期键。
- `title`：优先采用非空且不等于 URL 的新标题；如果新标题仍是 URL 占位，则保留已有非 URL 标题。
- `domain`：使用规范化后的主机名；不信任文件中手写的不一致域名。

与现有数据库记录合并时同样遵循上述规则（`createdAt` 保留已有值，`updatedAt` 更新为当前时间），导入记录忽略文件中的旧主键 `id`，由本地数据库分配新主键或保留被更新行的主键。

## 6. 两种导入模式与原子保护

### 合并导入（默认，推荐）

保留数据库现有记录，将备份中的有效记录逐 URL 合并进去。适合把多台设备或多个时间点的备份汇总到一起。

备份携带 `insights` 时同步合并洞察元数据：`urlFeedback` 中以备份值覆盖同 URL 的本地值，`dismissedTopicKeys` 取并集，`topicMeta` 暂存到 `settings.insightTopicMetaBackup`（同 key 保留本地暂存项），待下次重建聚类时恢复；本地已有的主题自定义标题、研究目标或非 `active` 状态优先保留。合并导入同时清空 `digests` 缓存以触发重新分析。

备份携带 `discover` 时同步合并收藏与关注数据：收藏按 `externalId`、订阅源与关注页面按 `url` 幂等补齐或更新，**不删除当前已有项**；已有收藏保留主键 `id`，`savedAt` 取本地与备份较大值；已有订阅源/关注页面保留主键 `id` 与 `createdAt`，`updatedAt` 取较大值。仅含 `discover`（或 `insights`）的备份也可直接合并导入，返回的历史记录计数为 0。

### 清空现有数据后恢复

用于将本地数据库完整回滚到备份时刻的状态。扩展会弹出明确的危险二次确认框，提示当前记录数和备份有效记录数。

替换模式在写入历史记录时会清空 `history` 及 `topics` / `topicPages` / `digests` / `recommendations` 派生与推荐缓存；备份中的 `insights` 元数据覆盖本地 `urlFeedback`、`dismissedTopicKeys` 与待恢复主题元数据，在下一次打开简报或重建分析时按新历史聚类并应用。系统设置（排除域名等）保持不变；当前本地的 `favorites` / `feeds` / `trackedPages` / `pageUpdates` / `pageSnapshots` 也保留，备份中携带的 `discover` 数据按上面的合并语义补齐或更新（不会删除当前已有收藏与关注）。仅含 `discover`/`insights` 且没有历史记录的替换导入不会清空推荐缓存。

可选开关 **“导入时应用当前排除域名规则”**：

- 默认关闭：完整恢复备份原貌，符合“恢复”直觉。
- 开启后：导入前先过滤当前排除域名命中的记录，预览界面已在导入按钮前明确展示该选项。

### 导入失败不破坏原库

- 所有格式、版本、数量与校验和检查都在数据库事务**开始之前**完成。预检失败时数据库零写入。
- 确认导入后，无论是合并还是清空后恢复，整个导入都在**单个 Dexie 读写事务**中执行。
- 如果第 2 个、第 3 个分块写入时发生异常（例如磁盘配额不足、事务中止或浏览器崩溃），IndexedDB/Dexie 会中止并回滚整个事务——包括之前的 `clear()` 和已写入的分块，原有数据保持不变。
- 导入成功后通过 `BroadcastChannel` 通知所有打开的 WebMemory 页面刷新统计、历史列表和 MiniSearch 索引。
