---
title: "feat: Raw + Dream + Tag + Digest memory system redesign"
type: feat
status: design
date: 2026-05-20
origin: docs/brainstorms/2026-05-19-memory-for-human-initial-idea.md
supersedes:
  - docs/brainstorms/2026-05-19-memory-for-human-initial-design.md
---

# Memory for Human：Raw + Dream + Tag + Digest 设计

## 核心理念

**“流水账 + 做梦”**：写入不分类，时间自动构建分类。

- **写入侧**：所有 memory 通过 adapter 落成 raw JSONL（流水账），零判断。
- **后台侧**：周期性 dreaming 从 raw 抽取主题、归一、追加到 tag 文件、重建 digest。
- **读取侧**：tag/digest 是 Markdown 日记本，人读为主。

替代原 `Conversation / Message / SessionDigest / DailyJournal` 模型——废弃强制的 session 边界和按天聚合，改用 **主题轴 (tag)** + **时间窗口 (digest)** 双正交维度。

## 三层架构

```
┌─────────────────────────────────────────────────────────┐
│  Layer 3: DIGEST   (cross-tag overview，按时间窗口)      │
│           now.md  +  YYYY-WNN.md                        │
├─────────────────────────────────────────────────────────┤
│  Layer 2: TAG      (主题轴，append-only 演化)           │
│           jwt-auth.md / memory-for-human-design.md ...  │
├─────────────────────────────────────────────────────────┤
│  Layer 1: RAW      (流水账，JSONL 分片)                 │
│           2026-05-19-001.jsonl ...                      │
└─────────────────────────────────────────────────────────┘
        ▲                          ▲
        │ 写入                      │ 触发
        │                          │
   Adapter (v1: OpenCode hook)   Dreaming (threshold + daily/weekly)
```

## 磁盘布局

User-scoped 而非 project-scoped（记忆跨项目）：

```
~/.memoryforhuman/
├── config.json
├── raw/
│   ├── 2026-05-19-001.jsonl       # 行数/字节/日期任一触发新片
│   ├── 2026-05-19-002.jsonl
│   ├── 2026-05-20-001.jsonl
│   └── blobs/
│       └── sha256-abc123....txt   # 内容寻址，自动去重
├── tags/
│   ├── memory-for-human-design.md
│   ├── jwt-auth.md
│   └── _aliases.json
├── digests/
│   ├── now.md                     # 永远是“当前”，每次 dreaming 重写
│   └── 2026-W19.md                # 跨周封存的历史快照（不可变）
├── state/
│   └── watermark.json             # dreaming 增量进度
├── locks/
│   ├── dreaming.lock              # 全局单例锁
│   └── shards/                    # per-shard flock
├── spool/                         # daemon 不在时 hook 落地
└── index.sqlite                   # 派生元数据（权重/活跃/计数）
                                   # 文件是 source of truth，DB 可重建
```

## Layer 1: Raw Memory

### Schema（JSONL，每行一条）

```json
{
  "id": "01HXYZ...",
  "ts": "2026-05-19T14:32:11.123Z",
  "ingested_at": "2026-05-19T14:32:11.456Z",
  "source": "opencode",
  "source_session_id": "ses_abc",
  "actor": "human",
  "kind": "message",
  "content": "...",
  "content_ref": null,
  "meta": {
    "opencode_hook": "post_message",
    "model": "claude-opus-4.7",
    "tokens": 1234
  }
}
```

| 字段 | 必填 | 说明 |
|---|---|---|
| `id` | ✅ | ULID，时间可排序 + 全局唯一 |
| `ts` | ✅ | adapter 报告的事件时间 |
| `source` | ✅ | adapter 标识，v1 = `"opencode"` |
| `actor` | ✅ | `human` / `agent` / `system` / `tool` |
| `kind` | ✅ | `message` / `tool_call` / `tool_result` / `event`（v1 只用 `message`） |
| `content` 或 `content_ref` | 二选一 | 大于 16KB（可配）走 blob，否则内联 |
| `meta` | ✅ | adapter 特有字段，至少 `{}` |

### 分片策略

任一触发新文件：

1. 当前文件行数 ≥ `raw.shard_max_lines`（默认 500）
2. 当前文件字节 ≥ `raw.shard_max_bytes`（默认 4 MB）
3. UTC 日期变更

### Blob

大内容（默认 > 16KB）走 `raw/blobs/sha256-<hash>.txt`，内容寻址自动去重。

### 写入路径

```
OpenCode hook → HTTP POST /ingest/opencode → Daemon
  → 校验 + 生成 ULID
  → 内容 > threshold → 写 blob，行内放 content_ref
  → append 当前 raw 分片（持 per-shard flock）
  → 更新 index.sqlite 计数器
  → 计数器 % threshold == 0 → 异步触发 dreaming
  → HTTP 200 (期望 ≤ 50ms)
```

### 降级承诺

- Daemon 不在 → hook 落 `spool/`，daemon 启动后消费
- Hook 调用是 fire-and-forget + 超时（默认 200ms），失败不阻塞 OpenCode
- `fsync` 默认关闭，崩溃最多丢最近几条；可配开

### OpenCode adapter v1 范围

- 只接 user message + assistant message
- 不接 tool_call / tool_result（v1.1）
- 不接 system message

## Layer 2: Tag

### Tag 文件 Schema（`tags/<canonical-tag>.md`）

```markdown
---
tag: jwt-auth
created: 2026-05-15T03:00:00Z
last_updated: 2026-05-19T03:00:00Z
weight: 12
mention_count: 5
aliases: [jwt, json-web-token, jwt-authentication]
---

# jwt-auth

## 2026-05-19T03:00
- weight: +3 (cumulative: 12)
- sources:
  - raw/2026-05-19-001.jsonl#L12-L34 (session ses_abc)
  - raw/2026-05-19-002.jsonl#L5-L18 (session ses_def)
- summary: 讨论了 refresh token 旋转策略，决定用 httpOnly cookie 存 access token，14 天 refresh 周期。

### Updates
- was: "考虑用 localStorage 存 token" (2026-05-15)
- now: "改用 httpOnly cookie，避免 XSS" (2026-05-19)

---

## 2026-05-17T03:00
- weight: +2 (cumulative: 9)
- sources:
  - raw/2026-05-17-001.jsonl#L45-L60 (session ses_xyz)
- summary: 初步选型 jsonwebtoken vs jose，决定用 jose。

---

## 2026-05-15T03:00
- weight: +7 (cumulative: 7)
- sources:
  - raw/2026-05-15-001.jsonl#L1-L80 (session ses_init)
- summary: 第一次讨论项目鉴权方案。
```

**结构承诺**：

- Frontmatter = 机器读字段（镜像到 index.sqlite，文件是 source of truth）
- 正文按时间**倒序** append，最新在上
- 每个 entry 三段固定：`weight` / `sources` / `summary`
- 可选 `Updates` 块仅在 LLM 显式判断"此次内容修订了之前认知"时生成
- `---` 作为 entry 分隔
- `sources` 用 `path#L<start>-L<end>` 引用

### `_aliases.json`

```json
{
  "version": 1,
  "aliases": {
    "jwt": "jwt-auth",
    "json-web-token": "jwt-auth",
    "nextjs": "next.js"
  },
  "canonical_tags": [
    "jwt-auth",
    "next.js",
    "memory-for-human-design"
  ]
}
```

Normalize 阶段先查 alias map（cheap），未命中才调 LLM 决定新 canonical 或追加 alias。

## Layer 3: Digest

### `now.md` & `YYYY-WNN.md`（Schema 完全一致）

```markdown
---
window: now
generated_at: 2026-05-19T03:00:00Z
covers_period: 2026-05-13 — 2026-05-19
raw_consumed: 01HXYZ001..01HXYZ523
---

# Digest: now (week of 2026-W20)

## Active tags by weight
1. [[jwt-auth]] — weight 12, 5 mentions this week
2. [[memory-for-human-design]] — weight 9, 8 mentions this week
3. [[svelte-migration]] — weight 6, 4 mentions this week

## Emerging narrative
本周认知主线是从「记忆系统的结构」转向「记忆系统的实现细节」。
[[memory-for-human-design]] 上从 brainstorm 走到了 tag/digest 分层方案，
然后立即拉出 [[jwt-auth]] 和 [[opencode-hooks]] 两个实现侧 tag……

## Shifts from previous window (2026-W19)
- 新出现：[[svelte-migration]], [[opencode-hooks]]
- 沉寂：[[nextjs-bug]]（本周 0 mention）
- 权重显著上升：[[memory-for-human-design]] (+4)

## Notable updates
- [[jwt-auth]] 修订了 token 存储策略（localStorage → httpOnly cookie）
- [[memory-for-human-design]] 修订了 digest 结构（分类 → 时间窗口）
```

**Cadence（v1 只两种）**：

- `now.md` — 每次 dreaming 完全重写，永远是"当前"
- `YYYY-WNN.md` — 跨周界时把上周末的 `now.md` 内容封存为周快照（不可变）
- 月/季/年 cadence 是 1 行配置扩展，按需加

**为什么时间窗口而非分类文件**：

- 不引入预设分类（current-focus / profile / decisions 等）—— 这是 hard 约束
- 与 tag 层正交：tag = 主题轴，digest = 时间轴
- 与 Logseq journal 精神一脉：journal 按天，digest 按周/月

## Dreaming Pipeline

### 触发

| 触发源 | 默认 | 说明 |
|---|---|---|
| Threshold | 每 500 条 raw | Ingestion 计数器 % threshold == 0 |
| Schedule | `daily` 03:00 | `daily` / `weekly` / `off` 三选一 |
| Manual | CLI `memoryforhuman dream` | 用户手动 |

三者共用 `dreaming.lock` 全局单例。后到者跳过 + 日志，不堆队列。

### 五阶段

```
0. 加 dreaming.lock，失败则跳过
1. 读 watermark.json，挑出已封闭分片中 id > watermark 的 raw 行，分 batch
2. EXTRACT (per batch, LLM): { tags: [...], summary: "..." }
3. NORMALIZE (alias map + LLM): tag → canonical map
4. WRITE TAG FILES (per-file lock + tmp+rename): append entry
5. REBUILD DIGEST: 重写 now.md，跨周则封存上周
释放 dreaming.lock
```

**关键设计**：

- **只读"已封闭分片"**：当前正在写入的 hot shard 不参与本次 dreaming，等它满了切到下一片再处理。完全规避读写并发。
- **Watermark 增量**：`state/watermark.json` 记录 `last_consumed_id`，崩溃可重跑。
- **失败时 watermark 不前移**：可能产生少量重复 entry，v1 接受；v2 加幂等 batch ID。
- **修订标注**：normalize 阶段额外问 LLM"此内容是否修订了 tag 中已有的某条认知"，仅在显式判定为修订时生成 `Updates` 块。
- **v1 只归一化（alias），不做层级合并**（`#jwt-auth` → `#auth`）。

## 权重算法（v1）

```
weight_increment_per_mention = 1
  + (is_human_authored ? 0.5 : 0)
  + (is_revision ? 0.5 : 0)

cumulative_weight = sum(increments) * decay(t)
  decay(t) = 0.5 ^ (days_since_mention / 30)
```

- 半衰期 30 天，符合"一个月没碰自然变次要"的直觉
- 用户原话 > agent 输出（防 agent 啰嗦刷权重）
- 修订加成，鼓励"我改主意了"进入 digest
- 衰减在**读取时**计算，文件不可变；index.sqlite 缓存供 digest 快速排序

## 并发与锁

```
1. Dreaming 全局单例锁：locks/dreaming.lock（PID + ts），stale 自动清理
2. Raw 分片锁：per-shard flock，毫秒级，ingestion 用
3. Tag/digest 文件锁：per-file，dreaming 用
4. index.sqlite：依赖 SQLite WAL + 行锁
```

**写入原子性**：所有 tag/digest 写入走 `*.tmp` + `rename`，崩溃不留半截文件。

## 配置（JSON）

`~/.memoryforhuman/config.json`：

```json
{
  "raw": {
    "shard_max_lines": 500,
    "shard_max_bytes": 4194304,
    "blob_threshold_bytes": 16384,
    "fsync": false
  },
  "dreaming": {
    "threshold": 500,
    "schedule": "daily",
    "schedule_time": "03:00",
    "timezone": "Australia/Sydney",
    "batch_max_lines": 50,
    "batch_max_tokens": 20000
  },
  "adapters": {
    "opencode": {
      "enabled": true,
      "ingest_port": 7821
    }
  },
  "llm": {
    "provider": "anthropic",
    "model": "claude-opus-4.7"
  }
}
```

- `dreaming.schedule`: `"daily"` / `"weekly"` / `"off"`（无 cron 表达式）
- `dreaming.schedule_time`: `HH:MM`，本地时区
- Daemon 内置 scheduler（简单 next-time 循环），不依赖系统 crontab

## V1 范围

### Must

| 模块 | 范围 |
|---|---|
| Raw 层 | JSONL 分片 + blob 寻址 + flock |
| OpenCode adapter | hook 接 user/assistant message，HTTP 推送 |
| Hook spool | daemon 不在时落地，启动后消费 |
| Daemon | TypeScript 进程，HTTP ingestion + 内置 scheduler |
| Dreaming | 5 阶段 pipeline，watermark 增量 |
| 触发 | threshold + daily/weekly + manual |
| Tag 文件 | Markdown 倒序 append + Updates 块 |
| Digest | `now.md` + 周快照 |
| Index | `index.sqlite` 缓存，可重建 |
| CLI | `start` / `stop` / `status` / `dream` / `install-hooks opencode` |
| 配置 | `config.json` |
| 锁 | dreaming 单例 + per-shard flock + tmp+rename |

### Non-Goals

| 不做 | 原因 / 推迟到 |
|---|---|
| Tool call / tool result 入 raw | v1.1 |
| 多 adapter（Claude Code/Cursor/Hermes/Codex/OpenClaw） | v1.1+，框架已通用 |
| 文件类型 memory 注入（PDF/md/图片/代码片段手动塞） | v2，反向验证 raw schema 通用性 |
| Tag 层级合并（`#jwt-auth` → `#auth`） | v2 |
| 用户手改 tag 文件被识别 / 回流 | v2 |
| 月/季/年 digest cadence | 配置扩展，按需 |
| Digest 以外其他视图（profile/decisions） | **永久不做**，违反"分类自动生长"原则 |
| Web UI 查询 | v2 单独项目 |
| Agent 调用 API 取 context | v2 |
| 向量检索 / 语义搜索 | v2 |
| Encryption at rest | v2 |
| 多用户 / 多 profile | 不需要 |
| 实时流式 token 捕获 | 沿用：只在 session 边界采集 |
| Manual import 作为核心路径 | 沿用：hooks-first，永久不做 |

### V1 验收口径

跑通一条端到端：

1. `memoryforhuman start` 启动 daemon
2. `memoryforhuman install-hooks opencode` 装 OpenCode hook
3. 用 OpenCode 聊天若干次（> 500 message）
4. 自动 dreaming（或手动 `memoryforhuman dream`）
5. `~/.memoryforhuman/tags/` 看见若干主题 .md，内容人读连贯
6. `~/.memoryforhuman/digests/now.md` 看见本周综述
7. 隔一周后 `digests/2026-WNN.md` 自动封存上周
8. Daemon 重启后 watermark 不丢，dreaming 不重复消费

不要求：好看的 CLI、跨平台测试矩阵、性能优化。能在 macOS 上对一个真实用户跑通即可。

### 失败/降级

- LLM 不可用 → ingest 不受影响，dreaming 跳过 + 日志，下次重试
- 磁盘满 → ingest 500，hook spool；dreaming abort
- 配置缺 LLM provider → daemon 启动正常，dreaming 报错，ingest 不影响
- dreaming 中途 kill → 锁清理，watermark 不前移，下次干净重跑

## 与既有 plan 的关系

本设计是**范围替换**，不是叠加：

- 概念替换：`Conversation` / `Message` / `SessionDigest` / `DailyJournal` → `RawMemory` / `Tag` / `Digest`
- 存储替换：SQLite 强结构化 → 文件优先（JSONL + Markdown），SQLite 仅作派生索引
- 既有两个 EasyHarness plan（`cli-daemon-api`、`nextjs-journal-web`）的处理留待新 plan 创建时决定，本 design 文档不强制 superseded 标记。

## 下一步

进入 writing-plans skill，基于本设计生成 EasyHarness 实施 plan：

- `docs/plans/2026-05-20-memory-system-raw-dream-tag-digest-easyharness.md`
- `docs/plans/2026-05-20-memory-system-raw-dream-tag-digest-easyharness-contract.md`
- `docs/plans/2026-05-20-memory-system-raw-dream-tag-digest-easyharness-sdd-spec.md`
