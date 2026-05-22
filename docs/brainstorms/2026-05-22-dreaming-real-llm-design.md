---
title: "feat: Dreaming real-LLM redesign"
type: feat
status: design
date: 2026-05-22
origin: docs/brainstorms/2026-05-20-memory-system-raw-dream-tag-digest-design.md
---

# Dreaming：从 Stub 升级到真模型调用

## 1. 背景与问题

当前 `dreaming` 流程骨架已就位（raw → batch → extract → write tag → build digest），但核心模型层是 stub：

| 组件 | 当前状态 | 期望 |
|------|---------|------|
| `DreamingModel.extract` | 硬编码 `tag="opencode"`，`summary = memory.content` | LLM 识别主题 tag + 生成简洁 summary |
| `DreamingModel.normalizeTags` | 原样返回 | LLM 归一同义/近义 tag |
| `DreamingModel.detectUpdates` | 永远返回 `[]` | LLM 判断本批 raw 是否更新已有 tag 的某条 source |
| Digest narrative | 硬编码 `"Current focus: {tags}"` | LLM 生成 emerging narrative |
| Weight 算法 | `1 + actorBonus + 2*updateBonus` | 设计文档要求 `1 + 0.5*human + 0.5*revision` |
| Tag entry render | `Weight: N` / `- raw_id (actor, ts)` | 设计要求 `weight: +X` + sources 列表；tag frontmatter 存每次 dreaming 重算后的 decayed score |

旧时代遗留：`generation.ts` (188 行) + `journal.ts` (11 行) 属 `Journal/SessionDigest` 模型，已被 raw+dream 取代，本次一并删除。

## 2. 方案选型：Workflow vs Free Agent

### 对比

| 维度 | Structured Workflow (5 阶段固定流程) | Free Agent (LLM + tools 自由决策) |
|------|--------------------------------------|-----------------------------------|
| 可预测性 | 高，每步输入输出已知 | 低，多轮 tool call 路径发散 |
| 可测试性 | 各阶段独立 mock 单元测试 | 端到端集成，难复现 |
| Token 成本 | 可估算（batch 内固定 1-2 次 call） | 不可控，可能 10+ tool calls/batch |
| 失败处理 | batch 级别可分类：坏数据可跳过，系统性失败留到下次重试 | 中间状态散落，难判断该跳过还是阻塞 |
| 与现有骨架契合 | 直接替换 stub `DreamingModel` 三方法 | 需要重构整个 dreaming 入口 |
| Tag/digest 长期资产保护 | 高，schema 严格 | 中，模型可能漂移格式 |
| 实现成本 | 中（写 prompt + zod schema） | 高（agent loop + tool 接入 + 防护） |
| 未来扩展（split/merge tag） | 在 extract 返回值加 `action` 字段即可 | 天然支持，但收益不抵成本 |

### 决策：**Structured Workflow**

理由：
- dreaming 是离线批处理，不需要"主动探索"
- 输入（raw memories）和输出（tag/digest markdown）schema 固定
- 失败可分类处理是硬需求：batch-local 坏数据不长期阻塞，provider/写盘等系统性失败不吞数据
- v1 不需要 split/merge tag，留 `action` 枚举给 v2

## 3. Pipeline 设计

5 阶段，每个 batch 顺序执行：

```
BATCH (algorithmic)
  → EXTRACT (LLM call #1, per memory or per chunk)
  → NORMALIZE (LLM call #2, per batch)
  → DETECT_UPDATE (LLM call #3, scope: 仅本批命中的 tag)
  → WRITE_TAG (algorithmic, append to tags/<canonical>.md)
  → BUILD_DIGEST (algorithmic + LLM call #4 for narrative only)
```

### 各阶段细节

#### 3.1 BATCH（算法）

- 从 watermark 之后扫 raw JSONL
- 按 `batch_max_lines` (默认 50) 和 `batch_max_tokens` (默认 20000) 切片
- 输出 `MemoryBatch[]`

#### 3.2 EXTRACT（LLM call #1）

- 输入：batch 内的 raw memories（id + actor + ts + content）
- 输出 schema（zod）：

```ts
{
  memory_id: string,
  tag: string,        // raw 形式，待 NORMALIZE
  summary: string,    // ≤ 200 字符
  action: "extract" | "split" | "merge" | "skip"  // v1 只接受 "extract"，其他视作 skip
}[]
```

- Prompt（英文）：要求识别核心主题 tag、生成一句话 summary
- 失败：由 `StructuredLLMClient` 统一重试；重试耗尽后按错误类型决定 skip 还是 pending retry（见 §6）

#### 3.3 NORMALIZE（LLM call #2）

- 输入：本 batch extract 出的所有 raw tag + `tags/_aliases.json` 中现有 canonical 列表
- 输出 schema：

```ts
{
  raw_tag: string,
  canonical_tag: string  // 可能 = raw_tag 或归一到已有 canonical
}[]
```

- 同步更新 `_aliases.json`

#### 3.4 DETECT_UPDATE（LLM call #3）

- 输入：本 batch 命中的每个 canonical tag → 其现有 sources（最近 N 条） + 本批 raw
- 输出 schema：

```ts
{
  memory_id: string,
  is_revision: boolean,     // 是否更新/修正某条已有 source
  revised_source_id?: string
}[]
```

- 仅对**本批 EXTRACT 命中的 tag** 跑（用户决策）

#### 3.5 WRITE_TAG（算法）

- 计算 weight：`weight_increment = 1 + 0.5*is_human + 0.5*is_revision`
- 每次 dreaming 重新计算 tag 当前权重：对该 tag 所有 sources 的 `weight_increment * decay(source.ts, now)` 求和
- weight 精度：float，保留 2 位小数
- 追加到 `tags/<canonical>.md`
- decay 公式：`0.5 ^ (days_since_source / 30)`；source 越老，对当前 tag 权重贡献越低

#### 3.6 BUILD_DIGEST（算法 + LLM call #4）

- Active tags：按 tag frontmatter 的当前 `weight` 排序，取 top N（算法）
- Emerging narrative：LLM 生成 2-3 句话叙述（唯一 LLM call）
- Shifts：对比上次 digest 的 active tags（算法）
- Notable updates：本周期 revision count > 0 的条目（算法收集）

## 4. Tag 文件格式

`tags/<canonical-slug>.md`：

```markdown
---
canonical: opencode
aliases: ["OpenCode", "open-code"]
created: 2026-05-19
last_mention: 2026-05-22T03:00:00Z
weight: 12.50
source_count: 8
---

# opencode

## 2026-05-22

weight: +1.50

User explored dreaming pipeline architecture and decided on structured workflow over free agent.

sources:
- 01HXXXXXXXXX (human, 2026-05-22T15:30:00Z)
- 01HXXXXXXXXY (assistant, 2026-05-22T15:31:00Z)

### Updates

- 01HXXXXXXXXZ revises 01HXXXXXXXAA: corrected batch size to 50 (was 100)

## 2026-05-21

weight: +1.00

...
```

### Schema 微调（vs 原设计文档）

1. **weight 改 float + decayed score**：原设计 int，改 2 位小数浮点；frontmatter 的 `weight` 是每次 dreaming 根据所有 sources 时间衰减后重算的当前分数
2. **sources 用 raw_id**：原设计 `path#L12-L34`，简化为 ULID（ULID 已可唯一定位 raw 行）
3. **Updates 块条件渲染**：仅在该日期块有 revision 时才出现

## 5. Digest 格式

`digests/now.md`：

```markdown
---
generated_at: 2026-05-22T03:00:00Z
window: rolling
active_tag_count: 5
---

# Now

## Active

| Tag | Weight | Sources | Last |
|-----|--------|---------|------|
| opencode | 12.50 | 8 | 2026-05-22 |
| dreaming | 7.50 | 6 | 2026-05-21 |
| ...

## Emerging

[LLM-generated 2-3 sentence narrative summarizing what's been on the user's mind, themes connecting active tags, and direction of focus.]

## Shifts

- ↑ dreaming (new this period)
- ↓ rails-style (last mention 14 days ago)

## Notable Updates

- opencode: 2 revisions this period
- llm-sdk-choice: superseded by structured-workflow decision
```

`digests/YYYY-WNN.md`：同 schema，但 `window: 2026-W21`，snapshot 固化不变。

### 各段生成方

| Section | Generator |
|---------|-----------|
| frontmatter | algorithmic |
| Active table | algorithmic (sorted by current tag `weight`) |
| Emerging narrative | **LLM (the only call)** |
| Shifts | algorithmic (diff vs last digest) |
| Notable Updates | algorithmic (collected from this period's revisions) |

## 6. 失败、重试与 watermark 策略

用户决策：**做简化版 batch 语义**，不追求完整多文件事务；如果 batch 内容本身处理失败，可以标记并跳过，watermark 推进；如果是 provider/auth/rate-limit/写盘等系统性失败，则不推进 watermark，重试 N 次后等下次 `dream` 再处理同一个 batch。

### 6.1 Batch 状态文件

统一记录到：

```text
state/dreaming/batches/<first_raw_id>..<last_raw_id>.json
```

```ts
type BatchStatus = "committed" | "failed_skipped" | "pending_retry" | "blocked";

interface DreamingBatchRecord {
  batch_id: string;
  status: BatchStatus;
  raw_ids: string[];
  watermark_before?: string;
  watermark_after: string;
  model: string;
  attempts: number;
  failed_stage?: "extract" | "normalize" | "detect_update" | "digest" | "write";
  error?: {
    code: LLMStageErrorCode | "write_failed" | "model_not_configured";
    message: string;
  };
  created_at: string;
  updated_at: string;
}
```

### 6.2 错误分类

| 类型 | 例子 | watermark | 本轮行为 |
|------|------|-----------|----------|
| batch-local irrecoverable | schema/semantic validation 多次失败、单 batch 超 token、模型始终无法从该 batch 产出合法 JSON | 推进到 `watermark_after` | 写 `failed_skipped`，继续处理后续 batch |
| transient provider | timeout、rate limit、5xx、provider unavailable | 不推进 | 重试 N 次；仍失败则写 `pending_retry`，结束本轮 |
| auth/config | no API key、invalid token、model not configured | 不推进 | 不重试或少量重试；写 `blocked`，结束本轮 |
| write/commit | disk full、permission、rename/write sqlite 失败 | 不推进 | 重试 N 次；仍失败则写 `pending_retry` 或 `blocked`，结束本轮 |

### 6.3 Watermark 规则

- `committed`：tag/digest/alias 写入成功后，watermark 推进到该 batch 的 `last_raw_id`。
- `failed_skipped`：确认还没有写 live tag/digest 后，watermark 也推进到该 batch 的 `last_raw_id`，避免坏 batch 永久阻塞。
- `pending_retry` / `blocked`：watermark 保持 `watermark_before`，下次 run 重新处理同一个 batch。
- write 阶段一旦失败，不继续处理后续 batch，避免 partial state 叠加。

### 6.4 CLI/daemon 报告

示例：

```text
batch raw-001..raw-050 committed
batch raw-051..raw-080 failed_skipped (stage: extract, code: llm_semantic_invalid)
batch raw-081..raw-120 pending_retry (stage: digest, code: llm_rate_limited), will retry next run
```

## 7. LLM Provider 抽象

决策：**dreaming pipeline 不直接依赖 Vercel AI SDK、LangChain 或 Copilot SDK**。项目自定义一层最小 provider interface，方便后续接 AI SDK、LangChain、本地模型或 OpenCode-style GitHub Copilot adapter。

### 7.1 Pipeline 依赖的唯一接口

```ts
// packages/memory/src/llm/client.ts
interface StructuredLLMClient {
  generateObject<T>(request: {
    stage: "extract" | "normalize" | "detect_update" | "digest";
    schema: z.ZodSchema<T>;
    system: string;
    user: string;
    model: string;
    timeoutMs?: number;
    retry?: {
      maxAttempts: number;
      backoffMs: number;
      maxBackoffMs: number;
    };
    validate?: (value: T) => void | Promise<void>;
  }): Promise<StageResult<T>>;
}

type StageResult<T> =
  | { ok: true; value: T; attempts: number; usage?: LLMUsage }
  | { ok: false; error: LLMStageError };
```

Pipeline 层只知道 `StructuredLLMClient`，不 import `ai`、LangChain、Copilot SDK。

### 7.2 Retry/validation 放在这一层

`StructuredLLMClient` 统一负责：

- provider 调用失败重试
- timeout / abort
- JSON parse 失败重试
- Zod schema validation 失败重试
- semantic validation 失败重试，例如：
  - `memory_id` 必须来自本 batch
  - EXTRACT 不能返回 hallucinated IDs
  - DETECT_UPDATE 的 `revised_source_id` 必须来自候选 sources
- 错误映射：
  - `llm_timeout`
  - `llm_rate_limited`
  - `llm_invalid_json`
  - `llm_schema_invalid`
  - `llm_semantic_invalid`
  - `llm_provider_auth`
  - `llm_provider_unavailable`

### 7.3 Adapter 分层

```text
dreaming pipeline
  -> StructuredLLMClient
    -> ai-sdk adapter
       -> openai / anthropic / google
    -> github-copilot adapter
       -> device flow / auth.json
       -> copilot_internal token exchange
       -> Copilot API
       -> generateText + JSON parse + Zod validate + retry
    -> future adapter
       -> langchain / local / ollama / etc.
```

### 7.4 AI SDK adapter

AI SDK 是首个 stable adapter：

- `ai` core
- `@ai-sdk/openai`
- `@ai-sdk/anthropic`
- `@ai-sdk/google`（后续可加）

优先使用当前 AI SDK structured output 路径：`generateText({ output: Output.object({ schema }) })`；如 provider 原生结构化输出不稳定，则退回 `generateText + JSON parse + Zod validate`。

### 7.5 GitHub Copilot adapter（experimental）

AI SDK 官方没有 GitHub Copilot provider。借鉴 OpenCode 的方式，自己实现 Copilot auth/token/provider adapter：

```text
GitHub OAuth refresh token
  -> https://api.github.com/copilot_internal/v2/token
  -> short-lived Copilot bearer token
  -> api.githubcopilot.com / api.individual.githubcopilot.com
  -> Copilot request layer
  -> StructuredLLMClient result
```

请求需要带 VS Code Copilot 风格 headers：

```text
User-Agent: GitHubCopilotChat/...
Editor-Version: vscode/...
Editor-Plugin-Version: copilot-chat/...
Copilot-Integration-Id: vscode-chat
```

限制：

- 标记为 experimental，不承诺 GitHub internal API 稳定性。
- 不假设 Copilot 支持稳定 `generateObject`；默认走 `generateText + JSON parse + Zod validate + retry`。
- auth/config/provider failure 归类为系统性失败，不推进 watermark。

## 8. Memory package 目录重构

目标结构：

```
packages/memory/src/
├── index.ts
├── llm/                       # 🆕 LLM client 抽象
│   ├── client.ts
│   ├── retry.ts
│   ├── adapters/
│   │   ├── ai-sdk.ts
│   │   └── github-copilot.ts
│   └── copilot/
│       ├── auth.ts
│       └── token.ts
├── dreaming/                  # 🆕 dreaming 拆模块
│   ├── index.ts              # 主入口（原 dreaming.ts 编排逻辑）
│   ├── pipeline/
│   │   ├── batch.ts
│   │   ├── batch-record.ts
│   │   ├── extract.ts
│   │   ├── normalize.ts
│   │   ├── detect-update.ts
│   │   ├── write-tag.ts
│   │   └── build-digest.ts
│   ├── prompts/              # 全英文
│   │   ├── extract.ts
│   │   ├── normalize.ts
│   │   ├── detect-update.ts
│   │   └── digest-narrative.ts
│   ├── format/
│   │   ├── tag-render.ts
│   │   ├── tag-parse.ts
│   │   ├── digest-render.ts
│   │   └── slug.ts
│   ├── weight.ts
│   ├── aliases.ts
│   └── locks.ts
└── schedule.ts (保持)
```

边界：`packages/summarizer` 保留已有 summary/journal legacy 相关能力直到 cleanup；新的 dreaming pipeline 目标入口迁移到 `packages/memory/src/dreaming/index.ts`，provider/model config 通过 `llm/` adapter 层隔离。

**删除**：
- `generation.ts` (188 行 Journal 遗留)
- `journal.ts` (11 行 Journal 遗留)
- 顶层 `packages/summarizer/src/dreaming.ts`（迁移到 `packages/memory/src/dreaming/index.ts`）
- 顶层 `prompts.ts`（拆到 `dreaming/prompts/`）

**注意**：删除前需 explore 确认 `storeJournalEntry` / `storeSessionDigest` / `listMessagesForDate` 等的调用方，纳入 plan 第一步。

## 9. 增量实现路径（12 步）

1. **Provider interface**：`StructuredLLMClient` / `StageResult` / `LLMStageError` 类型 + fake client 单测。
2. **Retry/validation 层**：统一 timeout、backoff、JSON parse、Zod validation、semantic validation、错误映射。
3. **AI SDK adapter**：接 OpenAI/Anthropic/Google；优先 `generateText + Output.object`，必要时 fallback 到 text JSON parsing。
4. **GitHub Copilot adapter (experimental)**：借鉴 OpenCode device flow + `copilot_internal/v2/token` + Copilot headers；默认 `generateText + JSON parse + Zod validate`。
5. **Batch record + watermark 语义**：新增 `state/dreaming/batches/<batch_id>.json`；实现 `committed` / `failed_skipped` / `pending_retry` / `blocked`。
6. **Prompts + Zod schemas**：4 个 prompt 文件 + 对应 schema + semantic validators。
7. **接入 EXTRACT**：替换 stub `extract`，端到端跑通单 batch；bad batch 可 `failed_skipped`。
8. **接入 NORMALIZE**：替换 stub + 维护 `_aliases.json`。
9. **接入 DETECT_UPDATE**：替换 stub，仅本批命中 tag scope。
10. **重写 weight + tag render/parse**：`1 + 0.5*human + 0.5*revision`，float 2 位，匹配新 tag format。
11. **接入 DIGEST narrative**：LLM call #4；systemic failure 进入 `pending_retry`，不推进 watermark。
12. **模块重构 + deprecated cleanup**：`dreaming.ts` 迁移到 `packages/memory/src/dreaming/index.ts`；删除 `generation.ts` / `journal.ts` / 相关 storage 方法（如安全）。

每步独立 commit，独立测试。

## 10. 开放问题（待 plan 阶段细化）

- 重试 N 的具体默认值（建议 3）
- LLM call 超时默认值（建议 60s for EXTRACT/NORMALIZE/DETECT，120s for DIGEST narrative）
- `failed_skipped` 是否需要 CLI 提供 `dream retry --batch <id>` 手动重跑入口
- Copilot experimental adapter 是否默认启用，还是需要显式配置 `provider: github-copilot-experimental`
- Active tags 在 digest 中取 top 多少（建议 10）
- DETECT_UPDATE 传入历史 sources 数量上限（建议 20，按 last_mention 倒序）
- `action: "split"|"merge"` 在 v1 强制视作 `"skip"` 时是否记录 warning 日志

## 11. 下一步

进 `easyharness-plan` 流程，生成：
- `docs/plans/2026-05-22-dreaming-real-llm-easyharness.md`
- `docs/plans/2026-05-22-dreaming-real-llm-easyharness-contract.md`
- `docs/plans/2026-05-22-dreaming-real-llm-easyharness-sdd-spec.md`
