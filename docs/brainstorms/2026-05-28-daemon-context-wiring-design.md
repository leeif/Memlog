---

## date: 2026-05-28
status: draft
topic: daemon-context-wiring
origin: docs/brainstorms/2026-05-25-pivot-tag-first-memory-system-design.md

# Daemon Context Wiring & Job System Design

## 1. Background

`packages/daemon/src/context.ts` 当前的 `buildDaemonContext` 只接通了 `tags`、`jobs.runJob`、`lifecycle` 三块。`ingest`、`retrieve`、`reports` 都是 `throw "production V2 context requires LLM wiring"` 的占位实现；worker 的 `handlers` 是 `{}`，`SqliteJobQueue` 构造了但没被消费。结果是：

- 任何打到 `/v2/ingest/*`、`/v2/retrieve`、`/v2/reports/*` 的请求都直接 500。
- Scheduler 每天往 jobs 表塞 5+2 个 consolidation/report 任务（合并后变成 1+2 + 每小时 ≤1 conflict-detect，见 §6），worker 抢到立即 `markFailed("no handler registered")`。
- ingest 子流程中 `deps.jobQueue.enqueue({kind:"trust-recompute"|"conflict-detect"})` 即使接通也无人处理。

本设计文档描述：把 ingest / retrieve / reports / 3 个 job handler（`conflict-detect`、`dailyConsolidation`、`dailyReport`/`weeklyReport`，合并了原本独立的 5+2 个）全部接通的方案，以及配套的 jobs 观测 API（route + CLI）。`@memlog/memory` 与 `@memlog/storage` 已经实现了下层逻辑，本工作主要是**装配**和**API 暴露**。

## 2. Scope

In scope：

- `buildDaemonContext` 重构：从单一函数演化为分层装配（config → providers → repos → services → handlers → context）。
- ingest / retrieve / reports 三个 `DaemonContext` 子接口的真实实现。
- 9 个 job handler 注册与依赖注入。  *(实际合并后只有 3 个：conflict-detect / dailyConsolidation / report，见 §6)*
- `/v2/jobs/inflight`（新）API 路由（包含 pending + running + 最近的 done/failed）。
- `memlog jobs list` / `memlog jobs show <id>`（新）CLI 子命令。
- daemon 启动的 provider 配置加载（LLM / embedding）。

Out of scope（留给后续 task）：

- 真正的 OpenCode plugin event payload schema 重做（CLI `--event-json` 入口）—— 当前 `--stdin` 接口已经够 plugin 用。
- 任何前端 / TUI 工作。

## 3. High-level architecture

```
┌──────────────────────────────────────────────────────────────────┐
│                     buildDaemonContext(args)                     │
│                                                                  │
│  ┌──────────┐  ┌──────────────┐  ┌──────────┐                    │
│  │ Config   │  │ LLM provider │  │ Embedder │                    │
│  └────┬─────┘  └──────┬───────┘  └────┬─────┘                    │
│       │               │                │                         │
│       ▼               ▼                ▼                         │
│  ┌─────────────────────────────────────────┐                     │
│  │  Repos: Fragment, Tag, TagEdge,         │                     │
│  │  Activity, AccessLog, EmbeddingIndex,   │                     │
│  │  JobRepo, ReportRepo (+ openMemoryDb)   │                     │
│  └────────────────────────┬────────────────┘                     │
│                           │                                      │
│                           ▼                                      │
│  ┌─────────────────────────────────────────┐                     │
│  │  Services                                │                    │
│  │   • IngestService                       │                     │
│  │   • RetrieveService                     │                     │
│  │   • ReportService                       │                     │
│  └────────────────────────┬────────────────┘                     │
│                           │                                      │
│       ┌───────────────────┴──────────────────┐                   │
│       ▼                                      ▼                   │
│  ┌──────────────┐                  ┌──────────────────┐          │
│  │ HTTP routes  │ ← DaemonContext  │ Scheduler+Worker │          │
│  └──────────────┘                  │  (3 handlers)    │          │
│                                    └──────────────────┘          │
└──────────────────────────────────────────────────────────────────┘
```

`DaemonContext` 仍然是 routes 的唯一接口，对外形状不变；变化集中在 `context.ts` 内部装配。

## 4. Config & provider construction

### 4.1 Daemon startup config

新增 `DaemonProviderConfig`：

```ts
interface DaemonProviderConfig {
  llm: {
    provider: "openai" | "anthropic" | "github-copilot" | "stub";
    model: string;
    baseUrl?: string;          // 仅自托管 / 代理场景
  };
  embedding: {
    enable: boolean;           // false 时 ingest 跳过 embedding 生成，retrieve 走纯关键词/tag 路径
    provider: "local" | "openai" | "fake";
    model?: string;            // local 默认 transformers.js onnx；openai 默认 text-embedding-3-small
    baseUrl?: string;
  };
}
```

`apiKey` / OAuth token 不进 `DaemonProviderConfig`——这些来自 `~/.memlog/auth.json`（见 `AuthConfig`），由 factory 在构造 client 时按 `provider` 从 auth.json 读取。

settings.json 实际形态：

```json
{
  "llm": {
    "provider": "github-copilot",
    "model": "gemini-3-flash-preview"
  },
  "embedding": {
    "enable": false,
    "provider": "local"
  }
}
```

读取顺序（first wins）：

1. `~/.memlog/settings.json`（`llm.{provider,model}` / `embedding.{enable,provider,model?}` 结构化字段，不含敏感信息）
2. `~/.memlog/auth.json`（API key / OAuth token，由 `memlog llm set` → `saveAuth` 写入；运行时由 `loadAuth` 读取，factory 按 `provider` 匹配）
3. 兜底默认：`llm = {provider:"stub", model:"stub"}`、`embedding = {enable:false, provider:"local"}`。

`auth.json` schema 沿用 `AuthConfig`（`packages/cli/src/commands/auth.ts:4`）：`{provider, accessToken, refreshToken?, expiresAt?}`。多 provider 共存需要时再扩成 `{providers: {[id]: AuthConfig}}`。

`stub` LLM 客户端的所有 `complete()` 返回固定占位字符串，让单元测试和 plugin 链路打通可以不依赖云服务。生产用户必须显式配置；如果配了 `stub`，启动时打印一个 WARN。

`embedding.enable = false` 时：
- ingest 路径跳过 `embed()` 调用、`fragment.embedding` 字段留空、`embeddingIndex.upsert` 不写。`ingestConversationTurn` 已有 `embeddingEnabled` 开关（`conversation-ingest.ts:88`），直接传透。
- retrieve 路径跳过 ANN 召回，只走 FTS keyword + tag 召回。`retrieve()` 也已有 `embeddingEnabled` 开关（`retrieve.ts:55`）。
- 这是默认状态，让用户在没配 embedding provider 时也能跑通基础流程。

### 4.2 LLM provider factory

新增 `packages/llm/src/factory.ts`：

```ts
export function createLLMClient(cfg: DaemonProviderConfig["llm"]): StructuredLLMClient;
```

内部按 `cfg.provider` switch，复用 `@memlog/llm` 已有的 OpenAI/Anthropic/Copilot 实现。需要的 access token 通过 `loadAuth(appDir)` 从 `~/.memlog/auth.json` 读取，按 `provider` 匹配。`StructuredLLMClient` 是 ingest/retrieval 用的统一接口（已有）。

**退役旧 factory**：`createMemoryStructuredLLMClient` 和 `createAuthFailureClient`（`packages/llm/src/factory.ts`）一并删除，re-export 也清掉（`packages/llm/src/index.ts:9`、`packages/memory/src/index.ts:9`）。理由：

- `createMemoryStructuredLLMClient` 的 provider 分发逻辑（copilot vs ai-sdk）平移进 `createLLMClient(cfg)`，入参从 `MemoryLLMModelStatus` 换成 `DaemonProviderConfig["llm"]`。
- `createAuthFailureClient` 的"调用就抛 `llm_provider_auth`"语义被新的 `stub` provider 取代——stub 返回固定占位字符串、不抛错，让 plugin / ingest 链路在未配置 LLM 时也能跑通；daemon 启动时打 WARN 提示用户配置。这样把"未配置"和"配错"的报错路径明确分开。

### 4.4 `model-config.ts` 清理

`packages/llm/src/model-config.ts` 是旧"summary model"概念的遗留，新设计 LLM 是全链路（ingest / retrieve / report / consolidation）共用，不再有"summary model"。处置：


| 导出                                                                                             | 处置                                                                                                                                                                                 |
| ---------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `configureSummaryModel`                                                                        | **重命名为 `configureLLM`**，落盘改为结构化的 `settings.llm = {provider, model}`；CLI `memlog models set` 同步改名为 `memlog llm set <provider>/<model>`（CLI 入参仍支持 `provider/model` 紧凑写法，内部拆分后写盘）。 |
| `getModelStatus`                                                                               | **删**（无调用）                                                                                                                                                                         |
| `testSummaryModel`                                                                             | **删**（无调用）                                                                                                                                                                         |
| `assertCanGenerateSummary`                                                                     | **删**（仅在 `index.ts:11` re-export）                                                                                                                                                  |
| `SummaryModelConfigRecord` / `ModelStatus` / `MemoryLLMModelStatus` / `TestSummaryModelResult` | **删**，被 `DaemonProviderConfig["llm"]` 取代                                                                                                                                           |


`@memlog/core/settings.ts` 的 `parseModelString` 保留——仍是 CLI 用户输入 (`memlog llm set openai/gpt-4o-mini`) 和 migration 的解析器，只是落盘形态变成结构化对象。

### 4.5 settings.json migration

旧 settings.json 含 `"model": "providerId/modelId"` 单字符串字段。daemon 启动加载时若检测到旧字段：

1. `parseModelString(old.model)` 拆出 `provider / model`
2. 写入 `settings.llm = {provider, model}`
3. 若没有 `settings.embedding`，补默认 `{enable: false, provider: "local"}`
4. 删除顶层旧 `model` 字段
5. 整文件回写

一次性 migration，无版本号管理（settings.json 体量小、单机使用，直接覆盖写）。后续如再演进 schema，按需加 `schemaVersion` 字段。

### 4.3 Embedding provider factory

`@memlog/embedding` 已有 transformers.js 本地实现（映射到 `"local"`）和 `fake-provider`，加一个 `createEmbeddingProvider(cfg)` 工厂集中分发；`"openai"` 走云端 embedding API。

## 5. Service layer

### 5.1 IngestService

封装两个流程，对应 `DaemonIngestContext` 的两个方法。

```ts
class IngestService {
  constructor(private deps: IngestServiceDeps) {}

  async ingestConversation(req: IngestConversationRequest): Promise<IngestResponse>;
  async ingestFile(req: IngestFileRequest): Promise<IngestResponse>;
}

interface IngestServiceDeps {
  db: Database;
  llm: StructuredLLMClient;
  embedding: EmbeddingProvider;
  repos: { fragmentRepo, tagRepo, tagEdgeRepo, activityRepo, embeddingIndex };
  jobQueue: JobQueue;          // SqliteJobQueue 实例
  now: () => Date;
  namespaceHints?: Record<string, TagNamespace>;
}
```

#### Conversation 流程

请求体已经经过 `IngestConversationRequestSchema` 校验：`{source, messages:[{speaker,text,agentId?}], occurred_at?}`（`routes/schemas.ts:10`）。HTTP schema 不含 `sessionId` / `turnId`，由 daemon 端补全：

1. 为这次 ingest 生成 `sessionId = source + ":" + ulid()`（client 没传时兜底；后续 schema 扩 optional `sessionId` 时让 plugin 传 OpenCode sessionID —— 见 §11 Q1）。
2. 按 `messages[]` 数组下标依次赋 `turnId = 0, 1, 2, ...`。
3. 对每条 message 组装成 `ConversationTurn` 调 `ingestConversationTurn({ turn, deps })`（`conversation-ingest.ts:56`），得到 `IngestedFragmentRef[]`。
4. 把所有 fragment 合并、按 `IngestResponseSchema.parse({fragments:[{id, contentSummary, tagIds}]})` 返回；`contentSummary` 取 fragment.content 前 80 字符 + ellipsis。

#### File 流程

`ingestFile({source, path, content, occurred_at?})`：直接调 `ingestFile()`（`memory/src/ingest/file-ingest.ts:24`）一次即可——它内部已经会调 `chunkFile`、`extractTagsFromText`、`canonicalizeTags`、embedding 写入、`updateCoOccurrenceOnInsert`、`jobQueue.enqueue`。Service 层不需要再外层 `chunkFile`。返回相同的 `{fragments}` 形状。

#### 错误处理

- LLM 调用超时 / 失败：包成 `IngestError("llm_unavailable", cause)`，route 层映射成 502。
- DB 失败：传播原始 SQLite 错误，route 层 500。
- 单个 message 失败不影响其他 message（per-message try/catch，失败的 message 在响应里以 `{id:null, error}` 形式出现 —— 需要扩 `IngestResponseSchema`）。这条留作 v2.1，v2.0 先全有/全无。

### 5.2 RetrieveService

```ts
class RetrieveService {
  async retrieve(args: { query, k?, withDebug? }): Promise<{
    fragments: Array<{id, content, score, tagIds}>;
    debug?: { reasoning, expandedTags };
  }>;
}
```

直接代理到 `@memlog/memory` 的 `retrieve()`（`retrieval/retrieve.ts:40`）：

1. 把入参 `k` 映射成 `RetrieveInput.limit`（默认 10）。
2. 其他参数（`vectorTopK`, `perTagLimit`, `minNpmi`, …）使用 `retrieve.ts` 的默认值；后续可通过 daemon config 覆盖。
3. 把返回的 `StitchedFragment[]` 拍平：
  ```ts
   fragments = stitched.map(s => ({
     id: s.fragment.id,
     content: s.fragment.content,
     score: s.score,
     tagIds: s.fragment.tagIds, // 实际取自 tagRepo.tagsForFragment, retrieve 内部已经查
   }));
  ```
4. `withDebug = true` 时填充 `debug.reasoning`（拼接 parseQuery 的 LLM 解释）和 `debug.expandedTags`（expandedTagIds → tag name）。

#### Tag graph (layer 3) 维护职责

Tag graph = `tag_edges` 表，由 **两段** 协作构建，IngestService 只负责第 1 段：

1. **Ingest 时（online，本服务内）**：每条 fragment 完成 tag canonicalization 后，立即调 `updateCoOccurrenceOnInsert({tagIds: fragment.tagIds, tagEdgeRepo, at: occurredAt})`（**实际函数名**，见 `ingest/co-occurrence.ts:9`）。它对 fragment 上所有 tag 两两 `bumpEdge`：`count += 1`、`last_seen_at = at`，行不存在则插入（NPMI 列先留 null/0）。这是 ingest 事务的一部分，**不入 job**。结构（哪些 tag 一起出现）在 ingest 当下就增量建好。
2. **每日 batch（offline，§6.4 dailyConsolidation 内的 step）**：
  - `npmiRecompute`：基于过去 30 天 fragment-tag 共现矩阵全量重算 `tag_edges.npmi`（需要全局概率，online 阶段算不了）。
  - `edgePruneAndDecay`：`npmi *= 0.95` 衰减 + 低分/长期 stale 边删除。
  - `tagMerge` / `tagSplit`：节点增删时迁移它们的边。

retrieve 端 `tag-expand.ts` 读 `tag_edges` 做种子 tag 扩展（用 NPMI 作权重）；所以 NPMI 字段在 batch 重算前可能滞后，但 graph 结构（边的存在性）始终是新的。

### 5.5 Fragment weight (rerank-time derived score)

替代原 `trust-recompute` job 的方案：不再用一个需要"全量重算 + 持久化"的 `fragment.trust` 字段做权重，rerank 时按当前现存的几个动态信号即时计算 `weightScore(fragment, now)`。这样既不引入 per-fragment 异步任务，也不需要 cron 全表重算。

`fragments.trust` 字段先保留为只读（**Option B**：ingest 路径仍调用 `scoreTrust(...)` 写入初值，但 retrieve rerank 不再消费它）。等 `weightScore` 上线稳定一段时间后，再发起一个独立 task 删字段、删 `packages/memory/src/ingest/trust.ts` 与 `updateTrust` 调用点。这样可以随时回滚到老逻辑。

```ts
export interface WeightInputs {
  sourceType: "conversation" | "file";
  speaker?: "user" | "assistant" | "system" | null;
  createdAt: string;             // ISO, fragments.created_at
  lastAccessedAt: string | null; // ISO, fragments.last_accessed_at（新增列）
  accessedCount: number;         // fragments.accessed_count
  status: "active" | "superseded" | "conflicted" | "duplicate"; // 实际 FragmentStatus
}

export function weightScore(inputs: WeightInputs, now: Date): number {
  // 1. base —— 来源 / 角色
  const base =
    inputs.sourceType === "file" ? 0.7 :
    inputs.speaker === "user" ? 1.0 :
    inputs.speaker === "assistant" ? 0.5 :
    0.3;

  // 2. freshness —— 半衰期 30 天
  const ageDays = (now.getTime() - new Date(inputs.createdAt).getTime()) / 86_400_000;
  const freshness = Math.pow(0.5, ageDays / 30);

  // 3. usage —— 累计召回次数（log 压缩，50 次 ≈ 满分）
  const usage = Math.log1p(inputs.accessedCount) / Math.log1p(50);

  // 4. recency —— 最近一次召回，半衰期 7 天；从未召回 = 0
  const recency = inputs.lastAccessedAt
    ? Math.pow(
        0.5,
        ((now.getTime() - new Date(inputs.lastAccessedAt).getTime()) / 86_400_000) / 7,
      )
    : 0;

  // 5. statusPenalty —— superseded / conflicted / duplicate 降权
  const statusPenalty =
    inputs.status === "superseded" ? 0.1 :
    inputs.status === "duplicate"  ? 0.1 :
    inputs.status === "conflicted" ? 0.7 :
    1.0;

  return (0.4 * base + 0.3 * freshness + 0.15 * usage + 0.15 * recency) * statusPenalty;
}
```

接入点：`packages/memory/src/retrieval/rerank.ts` 把当前 `weights.trust * fragment.trust` 改成 `weights.weight * weightScore({...inputs}, now)`；`RerankWeights.trust` 字段重命名为 `weight`。

**数据源**（注意与代码实际列名对齐）：
- `sourceType` ← `fragments.source_type`
- `createdAt` ← `fragments.created_at`
- `accessedCount` ← `fragments.accessed_count`（**注意**：列名带 `ed`，不是 `access_count`；`tag_activity.access_count` 是另一张表）
- `status` ← `fragments.status`（`FragmentStatus` 枚举，定义于 `core/src/domain/fragment.ts:5`；**没有 `cold` 值**，cold 只在 `canonical_tags.status` 上）
- `lastAccessedAt` ← **新增列** `fragments.last_accessed_at`：每次 `incrementAccessCount` 时一并写入 `now`。理由：rerank 要对 top-K 候选批量算 weight，从 `access_log` 反查 `MAX(accessed_at) WHERE fragment_id=?` 会触发 N+1；加列后单次 SELECT 就够。Migration 时已有行回填为 NULL（→ recency = 0）。

### 5.3 ReportService

`getOrCreateReport({period, key})`：

1. 查 `ReportRepo.findByPeriodAndKey(period, key)`（如果还没这个 repo，作为本设计的一部分新增；schema 已有 `reports` 表）。
2. 命中 → 直接返回 `{markdown, generated_at, model}`。
3. 未命中：
  - `period="daily"`，`key="YYYY-MM-DD"`：枚举当天 `activities`，调 `aggregateReportData({period:"daily", windowKey:key})` → 调 `renderReport({data, llm, period})` → 持久化到 `reports` → 返回。
    - `period="weekly"`：`key` 是该周一的 `YYYY-MM-DD`；同上但聚合 7 天窗口。
4. on-demand 渲染会和 Scheduler 的 daily/weekly job 重叠：用 `INSERT OR IGNORE` + 二次读取避免竞态。

## 6. Job handlers

worker 注册 3 个 handler（`conflict-detect`、`dailyConsolidation`、`dailyReport`/`weeklyReport`），统一 `JobHandler<Deps>` 签名：`(payload, deps, row) => Promise<void>`。

### 6.1 Deps bundle

为了避免每个 handler 各自传一组依赖，worker 接收一个 union deps 对象：

```ts
interface WorkerDeps {
  db: Database;
  llm: StructuredLLMClient;
  embedding: EmbeddingProvider;
  repos: {
    fragmentRepo, tagRepo, tagEdgeRepo, activityRepo,
    accessLogRepo, embeddingIndex, jobRepo, reportRepo,
  };
  now: () => Date;
  config: ConsolidationTuning;   // 见 6.7
}
```

每个 handler 只用自己需要的子集；TS 不强制最小依赖，运行时各取所需。

### 6.2 ~~`trust-recompute`~~ (removed)

被 §5.4 `weightScore`（rerank-time 派生）取代。`fragments.trust` 字段按 Option B 保留为只读：ingest 仍写初值（`scoreTrust(...)`），retrieve 不再消费；worker 不注册此 handler；ingest 路径不再 `jobQueue.enqueue({kind:"trust-recompute"})`。`packages/memory/src/jobs/trust-job.ts` 删除（见 §10.1）。

### 6.3 `conflict-detect` (batched)

**Payload**: `{fragmentIds: FragmentId[], scheduledFor?: "YYYY-MM-DD"}`

**触发改造**：不再 per-fragment 入队（旧的"每条 ingest fragment 一个 job"太重）。改为：

- ingest 路径把新 fragment id append 到 `pending_conflict_check(id, fragment_id, enqueued_at)` 表。
- 当表中堆积 ≥ `config.conflictBatchSize`（默认 20）→ 立即 flush 成一个 `conflict-detect` job，payload 携带这批 ids、清空表行。
- 不足 20 条时，Scheduler 每小时整点强制 flush 一次（payload 带剩余 ids），避免长尾长时间不检测。

`weightScore` 仍然依赖 `hasConflict` 信号，所以 handler 本体保留，只是入队策略变成 batch。

**流程**（复用 `jobs/conflict-detect.ts:61` 的单条逻辑，外层 for loop 遍历 `payload.fragmentIds`）：

1. 取目标 fragment 和它的 embedding。
2. 在同 source / 同 sessionId / 同 tag 子图内取 candidate fragments（最近 N 条，默认 50）。
3. 对每个 candidate 算 cosine similarity；> 阈值（0.85）的进入 LLM judge。
4. `ConflictJudge.judgeRelation({old, new})` → `ConflictVerdictSchema` enum（**实际代码值**，`jobs/conflict-detect.ts:11`）：`supersede | conflict | duplicate | supplement | independent`。
5. `applyVerdict()` 直接改 `fragment.status`（**不引入 `fragment_relations` 表**）：
  - `supersede` → 旧 fragment `status="superseded"`、`superseded_by=newId`；新 fragment `supersedes=oldId`。
  - `conflict` → 双方 `status="conflicted"`。
  - `duplicate` → 新 fragment `status="duplicate"`；旧 fragment `accessed_count += 1`。
  - `supplement` → noop（仅记 metric）。
  - `independent` → noop。
6. LLM 失败 → 抛错 → backoff。
7. `stub` LLM 客户端实现 `ConflictJudge.judgeRelation` 永远返回 `"independent"`，让未配置 LLM 的链路跑通。

**幂等**：`applyVerdict` 改的全是终态字段（`status`、`supersedes`/`superseded_by`），重复执行结果一致。

### 6.4 `dailyConsolidation` (merged job)

把原本独立的 `runTagMerge` / `runTagSplit` / `runNpmiRecompute` / `runEdgePruneAndDecay` / `runColdMark` 合并成**一个**每日 job。理由：

- 这 5 个 step 之间有自然依赖（npmi 应在 merge/split 之后；edgePrune 依赖最新 npmi）——单 job 内串行天生正确。
- 观测面 1 条 row 即可，失败 retry 也只重试一条。
- Scheduler 每天 03:00 只入一条 job，`CONSOLIDATION_JOB_TYPES` 退化为 `["dailyConsolidation"]`。

**Payload**:

```ts
{
  scheduledFor: "YYYY-MM-DD";
  lastCompletedStep?:
    | "tagMerge" | "tagSplit" | "npmiRecompute"
    | "edgePruneAndDecay" | "coldMark";   // retry 时跳过已完成的 step
}
```

**Step 顺序**（每个 step 内部幂等，失败时把当前进度写回 payload 后 throw）:

1. **tagMerge** —— 复用 §6.4(legacy) 的逻辑：相似 tag 合并，写 `tag_merge_log`，单次上限 `config.maxMergesPerRun = 100`。
2. **tagSplit** —— 大 tag 聚类拆分，单次上限 `config.maxSplitsPerRun = 20`。
3. **npmiRecompute** —— 过去 30 天 fragment-tag 共现重算 NPMI；`tagEdgeRepo.upsertNpmi`。
4. **edgePruneAndDecay** —— `npmi *= 0.95`；`< 0.1` 或 `count==0 && last_seen<now-90d` 删除。
5. **coldMark** —— 只标 **canonical tag** 的 cold（`canonical_tags.status="cold"`，已有 `consolidation/cold-mark.ts`）：`last_seen<now-60d` 且 `fragment_count<3` 且过去 30 天 access_count==0。**Fragment 没有 `cold` 状态**（`FragmentStatusSchema` 只有 `active/superseded/conflicted/duplicate`），MVP 不引入 fragment-cold。

**Step runner 骨架**:

```ts
const STEPS = [
  ["tagMerge",          runTagMerge],
  ["tagSplit",          runTagSplit],
  ["npmiRecompute",     runNpmiRecompute],
  ["edgePruneAndDecay", runEdgePruneAndDecay],
  ["coldMark",          runColdMark],
] as const;

async function dailyConsolidationHandler(payload, deps, row) {
  const startIdx = payload.lastCompletedStep
    ? STEPS.findIndex(([n]) => n === payload.lastCompletedStep) + 1
    : 0;
  for (let i = startIdx; i < STEPS.length; i++) {
    const [name, fn] = STEPS[i];
    try {
      await fn(deps);
    } catch (e) {
      // 持久化进度（即上一个成功的 step），让 worker retry 时跳过已完成的步骤
      deps.repos.jobRepo.updatePayload(row.id, {
        ...payload,
        lastCompletedStep: i === 0 ? undefined : STEPS[i - 1][0],
      });
      throw e;
    }
  }
}
```

`JobRepo.updatePayload(id, payload)` 是 §7.1 同步新增的小工具（一行 `UPDATE jobs SET payload=? WHERE id=?`）。

**幂等性**：5 个 step 本身都是幂等的（merge 已 dedup、npmi 是 upsert、edgePrune 是删存量、coldMark 是状态置位），即便 `lastCompletedStep` 没生效（如 daemon 崩了来不及写）重跑也安全，只是浪费时间。

### 6.5 ~~`runTagMerge` / `runTagSplit` / `runNpmiRecompute` / `runEdgePruneAndDecay` / `runColdMark`~~ (merged into §6.4)

这些独立 job 类型不再注册到 worker；它们的实现函数（`consolidation/tag-merge.ts`、`tag-split.ts`、`npmi-recompute.ts`、`edge-prune.ts`、`cold-mark.ts`）继续保留，被 §6.4 `dailyConsolidation` 内部按顺序直接调用。Scheduler 中 `CONSOLIDATION_JOB_TYPES` 改为单元素 `["dailyConsolidation"]`。

`tag-merge` 的 `--dry-run` 旁路改为 daemon adhoc 入口：`POST /v2/jobs/dailyConsolidation/run` 接受可选 `{onlySteps:["tagMerge"], dryRun:true}`，便于运维 review。

### 6.6 `dailyReport` / `weeklyReport`

**Payload**: `{scheduledFor: "YYYY-MM-DD"}`

**流程**：

1. 复用 §5.3 ReportService 的逻辑（worker 把 `reportService` 注入 deps）。
2. 调 `aggregateReportData({windowKey: scheduledFor, period: "daily"|"weekly"})` → `renderReport(...)`。
3. `reportRepo.upsert({period, key, markdown, generated_at, model})`。
4. 失败抛错 → backoff。

**幂等**：`INSERT OR REPLACE`，重复跑覆盖即可（model/markdown 可能微调）。

### 6.7 Schema additions

新增/确认的表与列（在 storage 包 migration 里加）：

- `tag_merge_log(id, from_tag_id, to_tag_id, similarity, decided_at, dry_run)` —— §6.4 tagMerge step 审计
- `reports(period, key, markdown, generated_at, model, PRIMARY KEY(period, key))` —— §5.3 ReportService
- `pending_conflict_check(id INTEGER PK, fragment_id, enqueued_at)` —— §6.3 batch buffer
- **新增列** `fragments.last_accessed_at DATETIME` —— §5.5 weightScore.recency 用，每次 `incrementAccessCount` 时一起写；已有行回填为 NULL

**不引入** `fragment_relations` 表：conflict-detect 的判决直接落到 `fragments.status` / `superseded_by` / `supersedes`（见 §6.3），无需 relation 表。

`fragments.trust` 字段**保留**（Option B，read-only）：ingest 仍按 `scoreTrust(...)` 写初值；rerank 不读。后续独立 task 把字段、`scoreTrust`、`updateTrust` 一并删除。

Tuning 表 `consolidation_config` 暂不引入；所有阈值放在 `DaemonProviderConfig.tuning` 里，热修改靠重启 daemon。

## 7. Jobs observability

### 7.1 `JobRepo` 扩展

新增方法：

```ts
listRecent(args: {
  statuses?: JobStatus[];      // 默认 ['pending','running','done','failed']
  limit: number;               // 默认 50
}): JobRow[];                   // 按 updated_at DESC

// §6.4 dailyConsolidation 用：保存 step 进度让 retry 跳过
updatePayload(id: number, payload: unknown): void;  // UPDATE jobs SET payload=?, updated_at=? WHERE id=?
```

`listRecent` 已存在但只按 id 排序、无 status 过滤；改造成支持过滤。`updatePayload` 为新方法。

### 7.2 HTTP routes

`packages/daemon/src/routes/jobs.ts` 已有 `POST /v2/jobs/:type/run`。新增：

```ts
GET /v2/jobs/inflight?limit=50
  → { jobs: JobSummary[] }
  // pending + running + 最近若干 done/failed，按 updated_at DESC

GET /v2/jobs/:id
  → JobDetail
  // 包含 payload、last_error、attempts
```

`limit` 控制总返回条数；pending+running 永远全量返回，剩余配额按 updated_at DESC 填充 done/failed。

`JobSummary`:

```ts
{ id, type, status, attempts, scheduled_at, updated_at, last_error?: string }
```

`DaemonJobsContext` 同步扩展：

```ts
interface DaemonJobsContext {
  knownTypes: readonly string[];
  runJob(type): { jobId };
  listInflight(limit: number): JobSummary[];   // 含 inflight + 近期完成
  getJob(id: number): JobDetail | null;
}
```

### 7.3 CLI

`memlog jobs` 子命令组：

```
memlog jobs list [--limit N]      # 调 GET /v2/jobs/inflight
memlog jobs show <id>             # 单条详情
memlog jobs run <type>            # 已有
```

实现位置：`packages/cli/src/commands/jobs.ts`（已存在）扩展 subcommand 分发。

输出格式：

- 默认人类可读 table（`id  type  status  attempts  scheduledAt  lastError?`）
- `--json` 输出 raw JSON（与 route 一致），方便脚本消费。

## 8. Wiring 改造步骤

按 plan 任务拆分（每条 = 一个可独立 evaluator 验证的 task）：


| #   | Task                                                                                 | 验收点                                                      |
| --- | ------------------------------------------------------------------------------------ | -------------------------------------------------------- |
| 1   | 新增 `DaemonProviderConfig` 加载 + LLM/embedding factory                                 | 单测：从 env / config.json 解析；factory 返回正确 client 类型         |
| 2   | 把 `buildDaemonContext` 拆成 config / providers / repos / services / handlers 模块        | 函数纯化、可单独测试；旧路由路径仍 200                                    |
| 3   | 实现 `IngestService` 并接到 `ctx.ingest`                                                  | `POST /v2/ingest/conversation` 返回真实 fragment id 列表       |
| 4   | 实现 `RetrieveService` 并接到 `ctx.retrieve`                                              | `POST /v2/retrieve` 召回 ≥ 1 条已 ingest 的 fragment          |
| 5   | 实现 `ReportService` + `ReportRepo` 并接到 `ctx.reports`                                  | `POST /v2/reports/...` 返回 markdown                       |
| 6   | 注册 3 个 job handler（`conflict-detect` batched、`dailyConsolidation`、`dailyReport`/`weeklyReport`）；worker.handlers 不再空；`Scheduler.CONSOLIDATION_JOB_TYPES` 改成单元素 `["dailyConsolidation"]`；Scheduler 新增每小时 flush `pending_conflict_check` 的 tick | adhoc `POST /v2/jobs/dailyConsolidation/run` 跑通 5 个 step；ingest 20 条触发 conflict-detect batch |
| 6b  | 实现 `weightScore(fragment, now)`（§5.4）并接入 `retrieval/rerank.ts`；`RerankWeights.trust` 改名 `weight` | 单测：覆盖 base/freshness/usage/recency/status 各分支；retrieve e2e 不再读 `fragment.trust` |
| 7   | 扩 `JobRepo.listRecent` 加 status 过滤，加 `GET /v2/jobs/inflight` 和 `GET /v2/jobs/:id` 路由 | `GET /v2/jobs/inflight` 返回数组                             |
| 8   | CLI 新增 `memlog jobs list / show` 子命令                                                 | `memlog jobs list` 在 daemon 跑着时输出非空                      |
| 9   | OpenCode plugin 从 `--stdin` 切换到带 sessionID 的真实路径                                     | plugin → daemon → fragment 落库 e2e 通                      |


## 9. 风险 & 注意

1. **LLM 调用成本**：每次 ingest 至少 2 个 LLM 调用（topic split + tag extract）+ 可能 1 个 occurred_at + 1 个 conflict judge。Scheduler 一天还会触发 ~10 次 consolidation/report。建议在 config 里支持 `llm.budgetPerDay`，超额时 ingest 走简化路径（无 topic split、无 LLM tag 提取，纯 embedding tag 匹配）。本设计先不实现，列入 v2.1。
2. **Worker 并发**：当前 `InProcessJobWorker` 是单消费者，没有并发处理。`dailyConsolidation` 单 job 串行跑 5 step，在 50k tag 规模可能 > 5 分钟。如必要再加 N 并发 worker；目前不需要。
3. **Plugin 失活**：plugin 静默 catch 所有错误。现状 `packages/cli/static/opencode/memlog.ts:47, 69` **无条件** `console.error`（OpenCode 默认吞 stderr，不会泄露给终端用户但落到 OpenCode 日志）。无需 DEBUG 开关。
4. **Migration 顺序**：`reports` / `tag_merge_log` / `pending_conflict_check` 新表 + `fragments.last_accessed_at` 新列必须在 services 真正调用前 migrate；DB version bump 进 `openMemoryDb`，`buildDaemonContext` 的 `dbVersion: 1` 写死改成读 `handle.schemaVersion`（§10.3）。
5. **Scheduler 入队频次**：daily 03:00 一条 `dailyConsolidation` + daily 06:00 一条 `dailyReport` + 周一 06:00 一条 `weeklyReport` + 每小时整点 ≤1 条 `conflict-detect`（仅 buffer 非空时）。日均 ~3-5 条 job，远低于改造前的 7+ 条。

## 10. Companion cleanup (dead / legacy code)

扫描发现的可一并清理项，建议作为本次 wiring refactor 的伴随任务，避免下一次扫描又遇到同一批：

### 10.1 删文件 / 删导出


| 路径                                                                     | 状况                                                                                   | 动作                                                                |
| ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------ | ----------------------------------------------------------------- |
| `packages/llm/src/auth.ts`                                             | `ProviderAuthConfig`、`validateProviderAuthConfig` 仅被同包测试引用，0 个 prod 调用               | 删整个文件                                                             |
| `packages/cli/src/index.ts`                                            | re-export `daemon.`* 和 `auth.*`，无任何 `from "@memlog/cli"` 消费方（CLI 经 `entry.ts` 二进制使用） | 删整个文件                                                             |
| `packages/cli/src/commands/auth.ts` `loadAuth`                         | 当前 0 调用，但 `providers.ts:160` / `copilot/auth.ts:16` 各自直接 `readFile("auth.json")` 重复实现读取逻辑 | **保留并推广** `loadAuth` 为 auth.json 的唯一入口，把两处直接 readFile 改成调用它（去重） |
| `packages/core/src/source-registry.ts`                                 | `registerSource / getSource / listSources` 仅自测试用，无 adapter 实际调用                      | 删文件 + `core/src/index.ts:3` 的 re-export                           |
| `packages/memory/src/jobs/trust-job.ts` | 被 §5.4 `weightScore` 取代；不再注册到 worker | **删整个文件** + `jobs/index.ts` / `memory/src/index.ts` re-export。**不删** `packages/memory/src/ingest/trust.ts`（Option B，ingest 仍写初值；待后续独立 task 删字段时一并移除） |
| `packages/memory/src/jobs/trust-job.ts:32` `conflictDetectStubHandler` | 已被 `jobs/conflict-detect.ts:61` 的真实实现取代                                              | 删 stub + `jobs/index.ts:4` 和 `memory/src/index.ts:48` 的 re-export |


### 10.2 重构：抽公共 util

- `cosineSim` 在 `memory/src/jobs/conflict-detect.ts:47`、`consolidation/tag-split.ts:42`、`consolidation/tag-merge.ts:32` 三处 **完全相同的 Float32Array 实现**。抽到 `packages/memory/src/math/cosine.ts`（或 `@memlog/embedding`）单点导出，三处改 import。

### 10.3 daemon context 里的散落 stub

除了已知的 ingest/retrieve/reports stub，还有：

- `packages/daemon/src/context.ts:29-30` —— `const queue = new SqliteJobQueue(jobRepo); void queue;` 构造完就 `void` 丢掉。本设计 §5.1 已经规划把 `queue` 注入 IngestService.deps，届时这条 `void` 消失。
- `packages/daemon/src/context.ts:141` —— `dbVersion: 1` 写死，应来自 `openMemoryDb` 的实际版本号。修正方式：`openMemoryDb` 已经返回 `handle`，扩 `handle.schemaVersion` 字段，context 直接取用。

### 10.4 测试 fixture 误入 production barrel

- `packages/embedding/src/index.ts:2` re-export `FakeEmbeddingProvider`，但消费方只剩 `*.test.ts` 和 `e2e/src/perf.bench.ts` / `integration-stub.test.ts`。动作：把 `fake-provider.ts` 挪到 `packages/embedding/test/` 并改 test imports（推荐），或拆出 `@memlog/embedding/testing` 子路径导出；总之让它从 prod 类型表面消失。

### 10.5 CLI 入口对齐

- `packages/cli/src/entry.ts:17-31` `HELP_TEXT` 只列了 `daemon / models / hooks`，但 switch 里实际处理 `recall / tags / report / jobs / ingest`。补全 help text。
- `case "models":` 跟着 §4.4 改名为 `case "llm":`，help text 同步。
- `commands/copilot.ts` / `commands/auth.ts` 实际是被 `models.ts` 用的 lib 助手，不是顶层命令。挪到 `commands/_lib/` 或 `internal/` 减少误导。

### 10.6 重复 health 路由

- `packages/daemon/src/server.ts:42` 注册了一个未版本化的 `/healthz`，和 `routes/healthz.ts` 的 `/v2/healthz` 重复。本设计期内删未版本化版本（如果有外部客户端依赖再补 deprecation 期，但当前没有）。

### 10.7 `SettingsSchema` 重构：从扁平 `model` 字符串到结构化 `llm` / `embedding`

- `packages/core/src/settings.ts:24-27` 的扁平 `model: string` 字段被 `llm: {provider, model}` + `embedding: {enable, provider, model?}` 取代。zod schema 同步更新。
- `parseModelString`（`core/src/settings.ts:84-99`）保留——CLI 用户输入解析 + settings.json migration 都用它。
- 同包内任何残留的"扁平 model 字符串"读取点（grep `settings.model` / `loadSettings(...).model`）改为 `settings.llm.model` 等结构化读取。

### 10.8 task 拆分建议

在 §8 任务表后追加 cleanup task：


| #   | Task                                                                 |
| --- | -------------------------------------------------------------------- |
| 10  | 删除 §10.1 列出的 5 项死代码（含 re-exports）                                    |
| 11  | 抽 `cosineSim` 到公共 util，三处改 import                                    |
| 12  | `FakeEmbeddingProvider` 移出 production barrel                         |
| 13  | CLI `entry.ts` help text 补全 + `models→llm` 切换（与 §4.4 联动）             |
| 14  | 删未版本化 `/healthz`，统一 `/v2/healthz`                                    |
| 15  | `SettingsSchema` 重构：删除扁平 `model` 字段，加 `llm: {provider, model}` + `embedding: {enable, provider, model?}`；实现 §4.5 migration |


## 11. Open questions

1. `IngestConversationRequest` 没有 `sessionId` 字段，但 plugin 想送 OpenCode 的 sessionID。要不要扩 schema？（建议：扩，作为 optional 字段，落到 `provenance.session_id`。）
2. Daily/weekly report 的 LLM 用哪个模型？config 应该允许独立配置 `llm.reportModel`，避免 ingest 用 sonnet、report 用 haiku 之类的需求被锁死。
3. ConflictJudge 的实现还没有产线 LLM 版本，只有 stub。这个 task 是否包含写真实 prompt？（建议：包含，且单测 mock LLM 验证 prompt 形状。）
4. **`weightScore` 系数与半衰期调参**：当前 `(0.4 base + 0.3 freshness + 0.15 usage + 0.15 recency) × statusPenalty`、freshness 半衰期 30 天、recency 半衰期 7 天、usage 满分点 50 次——都是手拍的初值。是否需要一个离线 evaluator（拿历史 retrieve 日志 + 人工标注 top-k 命中率）来扫一遍？短期建议先上线观察再调。
5. **何时正式删 `fragments.trust`**：Option B 留了字段做平滑回滚。建议触发删除的标志：（a）`weightScore` 已上线 2 周无 retrieve 质量回归告警；（b）没有任何 SQL/代码引用 `fragments.trust`。届时拆独立 task：去 `scoreTrust` 调用、drop column、删 `ingest/trust.ts`。


## 12. E2E integration test refactor

现状（`packages/e2e/src/`）：

| 文件 | 行数 | 测什么 | 怎么驱动 CLI | 备注 |
|---|---|---|---|---|
| `integration.test.ts` | 145 | daemon start/status/stop lifecycle | **subprocess** `memlog.mjs` | 唯一覆盖 CLI↔daemon HTTP 契约的测试 |
| `integration-stub.test.ts` | 408 | 完整 pipeline（ingest→tags→recall→npmi） | **in-process** import command 模块 | 手写 `DaemonContext` mock，stub LLM + FakeEmbedding |
| `integration-real.test.ts` | 418 | 同上 | **in-process** | 与 stub 文件 ~85% 重复；real ai-sdk + transformers，env-gated |

**问题**：stub/real 两个文件手工装配 `DaemonContext` 和 `ingestDeps`，绕过了 `buildDaemonContext` 真实路径，对装配 bug **完全无感**——这正是本设计要解决的核心问题（§3）。重构后 `buildDaemonContext` 会按 `~/.memlog/settings.json` 自动选 provider，测试不再需要手写 mock。

**改造目标**（在本设计的实现 task 全部落地后进行，作为收尾 task）：

1. **删除** `packages/e2e/src/integration.test.ts`：start/stop/status 流程会被 stub / real 两个新文件的 `beforeAll`/`afterAll` 顺带覆盖；单独的 lifecycle 测试变冗余。
2. **`integration-stub.test.ts` 改造**为 subprocess 驱动：
   - `beforeAll`：mkdtemp `appDir`；写 `settings.json` = `{llm:{provider:"stub", model:"stub"}, embedding:{enable:false, provider:"local"}}`；占 ephemeral port；`spawn memlog daemon start`。
   - 用例：subprocess 跑 `memlog ingest --source test --stdin`、`memlog ingest --file ...`、`memlog tags --limit 100`、`memlog jobs run dailyConsolidation`、`fetch /v2/tags/graph`、`memlog recall ...`。
   - `afterAll`：`memlog daemon stop`、`rmSync appDir`。
3. **`integration-real.test.ts` 改造**同上，差异仅：
   - settings.json 写 `{llm:{provider: process.env.MEMLOG_E2E_LLM_PROVIDER ?? "openai", model: process.env.MEMLOG_E2E_LLM_MODEL}, embedding:{enable:true, provider:"local", model: EMBED_MODEL}}`。
   - auth.json 写 `{provider:"openai", accessToken: process.env.OPENAI_API_KEY}`（由 test 直接 `writeFileSync`，不走 `memlog llm set` CLI 路径，避免提示交互）。
   - `describe.skipIf(!process.env.MEMLOG_E2E_REAL)`、超时放宽到 180s。
   - 断言放宽：不假设具体 tag 名，只验结构（fragment id 格式、tag list 非空、graph edges ≥ 1、recall 输出包含 ULID 行）。
4. **共享辅助**：`runCli(args, env, opts?)` + `getFreePort()` + `makeCollector()` 抽到 `packages/e2e/src/_helpers.ts`（带下划线避免被 vitest 当成测试文件）。两个 test 文件各 ~150 行。

**预期效果**：
- 总行数 145 + 408 + 418 = **971 行 → 约 300 行**（节省 ~67%）。
- 测试链路真正经过 `buildDaemonContext` + HTTP + CLI subprocess，能捕获本次重构最容易出 bug 的**装配**和**契约**问题。
- 不再依赖 `FakeEmbeddingProvider` re-export（与 §10.4 联动）和手写 `DaemonContext` mock。

**前置依赖**（必须先完成才能动这个 task）：
- §8 task 1（`DaemonProviderConfig` + settings.json 读取）
- §8 task 3 / 4 / 5（IngestService / RetrieveService / ReportService 接通）
- §8 task 6（job handlers 注册，包括 `dailyConsolidation`）
- §10.7（settings.json 结构化字段）
- §4.1 stub LLM client 实现

**追加到 §10.8 task 列表**：

| # | Task |
|---|---|
| 16 | E2E test refactor：删 `integration.test.ts`，将 `integration-stub.test.ts` / `integration-real.test.ts` 改成 subprocess 驱动，settings.json + auth.json 驱动 provider 选择；抽 `_helpers.ts` |


