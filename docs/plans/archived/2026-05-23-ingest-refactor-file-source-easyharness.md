---
title: Ingest 边界重构 + File Source 解锁
date: 2026-05-23
status: draft
origin: docs/brainstorms/2026-05-19-memory-for-human-initial-design.md
contract: 2026-05-23-ingest-refactor-file-source-easyharness-contract.md
sdd: 2026-05-23-ingest-refactor-file-source-easyharness-sdd-spec.md
---

# Plan: Ingest 边界重构 + File Source 解锁

## Context

当前 repo review 暴露了三类阻碍后续演进的问题：

1. **两套并存但只用一套的 memory model**：`core/src/domain.ts` 同时定义了 `RawMemorySchema`（dreaming pipeline 实际消费）与 `RawEventSchema`/`MessageSchema`/`ConversationSchema`/`SessionDigestSchema`/`JournalEntrySchema`（SQLite 有 DDL 但 ingest 路径不写入）。新增代码会在两套模型之间摇摆。
2. **Storage 是 1144 行的 god module**（`packages/storage/src/index.ts`），把 SQLite、NDJSON shard、watermark、spool、tag 统计全揉一起，难以扩展和 mock。
3. **Ingest 边界完全不可插拔**：`Source` 是封闭 enum，`normalize.ts` 与 `daemon/routes/ingest.ts` 都硬编码 `if (source !== "opencode") return [];`。这直接阻塞用户下一步要做的 file ingest。

附加的工程债：跨包 import 走 `../../llm/src/...` 相对路径，破坏 workspace 边界。

**目标**：完成 P0（数据模型统一 + storage 拆分 + workspace 边界）与 P1（Source registry + MemorySource 接口 + file ingest CLI），让 file ingest 真正能跑通；P2（事件总线 + 实时检索）留作后续 plan。

## Recommended Approach

按依赖顺序串行，分两段：

- **P0 段**：先清理数据模型与 storage，让后续接口改造在干净的地基上做。
- **P1 段**：把 Source 从 enum 提成 registry，拆 `HookAdapter`，最后落地 `file` source + CLI 命令。

## Target File Tree (changes only)

```
packages/
  core/src/
    domain.ts                    # 删除未使用的 SQLite 模型 schema/type
    validation.ts                # 同步移除引用
    source-registry.ts           # NEW: 全局 source 注册表
  storage/src/
    index.ts                     # 缩减为 re-export，原内容拆出
    raw.ts                       # NEW: appendRawMemory / readClosedShards / watermark
    sqlite.ts                    # NEW: SQLite index (仅 tag 统计/digest 派生)
    spool.ts                     # NEW: drainSpool / enqueueSpool
    tags.ts                      # NEW: tag md 读写 + alias
    blob.ts                      # NEW: content_ref + sha256 dedupe (供 file source 用)
  adapters/src/
    index.ts                     # 拆 HookAdapter → HookInstaller + MemorySource
    memory-source.ts             # NEW: MemorySource interface
    hook-installer.ts            # NEW: HookInstaller interface (optional)
    sources/
      opencode.ts                # 实现 MemorySource
      file.ts                    # NEW: file MemorySource (PDF/md/txt MVP: md/txt)
      claude-code.ts/...         # 改为 MemorySource stub，注册到 registry
    normalize.ts                 # 删除 opencode 硬编码，改走 registry
  daemon/src/routes/
    ingest.ts                    # 删除 opencode 硬编码，改走 registry
  cli/src/commands/
    ingest.ts                    # 新增 `ingest file <path>` 子命令
  core/package.json              # NEW
  storage/package.json           # NEW
  llm/package.json               # NEW
  memory/package.json            # NEW
  adapters/package.json          # NEW
  daemon/package.json            # NEW
  cli/package.json               # 改 deps 走 workspace:*
```

跨包 import 全部改成 `@memoryforhuman/<pkg>` 形式，由 pnpm workspace 解析。

## Tasks

### Task 1: ✅ DONE — 删除未使用的 SQLite memory model + 配套代码（P0，扩大版）
- Files:
  - Modify: `packages/core/src/domain.ts`（删 `RawEventSchema`/`MessageSchema`/`ConversationSchema`/`ProvenanceLinkSchema`/`SessionDigestSchema`/`JournalEntrySchema` 及对应 type）
  - Modify: `packages/core/src/validation.ts`（移除引用，保留 RawMemory 相关）
  - Modify: `packages/storage/src/index.ts`（删 `storeRawEvent`/`StoredRawEvent`/`NormalizedRecords`/`getProvenanceLink` 及 raw_events/messages/conversations/provenance_links/session_digests/journals 的 DDL 与读写代码）
  - Delete: `packages/adapters/src/open-source.ts`、`packages/daemon/src/routes/open.ts`、`packages/daemon/src/routes/journals.ts`、`packages/daemon/test/open.test.ts`、`packages/daemon/test/journals.test.ts`
  - Modify: `packages/daemon/src/server.ts`（移除 `/api/provenance/:id/open` 与 `/api/journals/:date/generate` 路由注册）
  - Modify: `packages/core/test/domain.test.ts`、`packages/storage/test/storage.test.ts`、`packages/adapters/test/normalize.test.ts`（清理相关用例）
- Complexity: complex
- Dependencies: none
- Description: 一次性删除从未被 ingest 路径填充的 schema、类型、storage API、daemon 路由与对应测试。保留 `RawMemorySchema`、`TagFrontmatterSchema`、`TagAliasFileSchema`、`DigestSchema`、`appendRawMemory`、`readClosedShards` 等 RawMemory 通路。所有引用必须删干净（grep 验证）。

### Task 2: ✅ DONE — 为每个 package 添加 package.json + workspace 引用（P0）
- Files:
  - Create: `packages/{core,storage,llm,memory,adapters,daemon}/package.json`，各自 name 为 `@memoryforhuman/<pkg>`
  - Modify: `packages/cli/package.json`（deps 改 `"@memoryforhuman/daemon": "workspace:*"` 等）
  - Modify: 全部 `../../<pkg>/src/...` 相对 import → `@memoryforhuman/<pkg>`
  - Modify: 根 `tsconfig.base.json`（如需 paths）
- Complexity: medium
- Dependencies: none（可与 Task 1 并行）
- Description: 建立真正的 workspace 边界。每个 package.json 的 `main`/`types` 指向 `src/index.ts`，由 vitest/tsc 通过 workspace 解析。`pnpm install` 后 `pnpm test` 全绿。

### Task 3: ✅ DONE — 拆分 storage god module（P0）
- Files:
  - Create: `packages/storage/src/raw.ts`、`sqlite.ts`、`spool.ts`、`tags.ts`、`blob.ts`
  - Modify: `packages/storage/src/index.ts`（缩减为 re-export barrel，<100 行）
  - Modify: `packages/storage/test/storage.test.ts`（按新模块组织或保留 e2e 风格）
- Complexity: complex
- Dependencies: Task 1, Task 2
- Description: 按职责拆分，`index.ts` 仅作 barrel 与构造器组装。**对外 API 不破坏**——所有现存 import 路径仍可通过 barrel 解析。`blob.ts` 暴露 `putBlob(content): {ref, sha256}` 与 `getBlob(ref)`，为 file source 复用。

### Task 4: ✅ DONE — 引入 Source registry（P1）
- Files:
  - Create: `packages/core/src/source-registry.ts`
  - Modify: `packages/core/src/domain.ts`（`Source` 从 `z.enum([...])` 改为 `z.string()` + 运行时 registry 校验；导出 `SourceId` 类型为 string）
  - Modify: `packages/core/src/validation.ts`
- Complexity: medium
- Dependencies: Task 1
- Description: 提供 `registerSource(adapter)` / `getSource(id)` / `listSources()`。校验从 schema 静态 enum 转为 registry 动态查表。registry 是模块级 singleton，幂等（同 id 再注册抛错）。

### Task 5: ✅ DONE — 抽象 MemorySource + HookInstaller 接口（P1）
- Files:
  - Create: `packages/adapters/src/memory-source.ts`（`MemorySource` 接口：`id`, `normalize(payload, ctx) => RawMemory[]`, 可选 `idempotencyKey(payload)`）
  - Create: `packages/adapters/src/hook-installer.ts`（`HookInstaller`：`id`, `install()`, `uninstall()`, `status()`）
  - Modify: `packages/adapters/src/index.ts`（拆掉旧 `HookAdapter`；保留向后兼容的合成函数 `defineAdapter({source, hook?})` 可选）
  - Modify: `packages/adapters/src/sources/*.ts`（每个文件 export `default` 为 `MemorySource`；opencode 把 normalize 逻辑搬过来）
  - Modify: `packages/adapters/src/normalize.ts`（删 `if (source !== "opencode")`，改用 `getSource(id).normalize(...)`；保留为薄 dispatch 层）
- Complexity: complex
- Dependencies: Task 4
- Description: `HookInstaller` 与 `MemorySource` 解耦——file source 只需后者。所有 `sources/*.ts` 在模块加载时调用 `registerSource(self)`。

### Task 6: ✅ DONE — Daemon ingest 路由走 registry（P1）
- Files:
  - Modify: `packages/daemon/src/routes/ingest.ts`（删第 32 行硬编码；改为 `const src = getSource(sourceId); if (!src) return 404; const raws = src.normalize(payload, ctx);`）
  - Modify: `packages/daemon/src/server.ts`（启动时确保所有 source 模块被 import，触发自注册）
  - Modify: `packages/daemon/test/*.ts`（断言未注册 source 返回 404）
- Complexity: simple
- Dependencies: Task 5
- Description: 路由对 source 不再做白名单，完全由 registry 决定支持哪些。

### Task 7: ✅ DONE — 实现 `file` MemorySource + CLI `ingest file <path>`（P1）
- Files:
  - Create: `packages/adapters/src/sources/file.ts`（支持 `.md` / `.txt` 两种 MVP 类型；其它后缀报 unsupported；通过 `putBlob` 存原文，`RawMemory.content_ref` 指向 blob；`actor="file"`, `kind="document"`, `meta.path` / `meta.mime` / `meta.sha256`）
  - Modify: `packages/cli/src/commands/ingest.ts`（新增子命令 `file <path>`：读文件 → 走 `MemorySource.normalize` → 调用 `storage.appendRawMemory`，**不走 HTTP**，避免大文件 POST）
  - Modify: `packages/cli/src/entry.ts`（注册子命令）
  - Create: `packages/adapters/test/sources/file.test.ts`
  - Create: `packages/cli/test/ingest-file.test.ts`（用 tmpdir + fixture .md）
- Complexity: complex
- Dependencies: Task 3, Task 5
- Description: 实际跑通文件类型 ingest。**幂等性**：同一文件 sha256 已存在则跳过 append（返回 `skipped`）。CLI 退出码 0=ingested, 0=skipped(同样成功), 1=error，stdout 输出 `{status, raw_id?, sha256}`。

## Out of Scope (defer to follow-up plan)

- P2-1: `storage.appendRawMemory` 之后 emit 事件，dreaming 监听阈值立即调度
- P2-2: raw 实时检索通道（未做梦的 raw 也可查）
- Tag merge / 层级合并
- PDF/code 等其它 file 类型（先 md/txt MVP）

## Verification

End-to-end 验证由 contract 与 SDD spec 覆盖。本地 smoke：

```bash
pnpm install
pnpm typecheck
pnpm test
# file ingest 烟雾测试
echo "# hello" > /tmp/note.md
node packages/cli/memoryforhuman.mjs ingest file /tmp/note.md
node packages/cli/memoryforhuman.mjs dream --once
ls $MFH_HOME/tags  # 应出现新 tag
```

逐 task 通过 `easyharness-evaluator` 校验。所有 AC 通过后在本文件与 contract 标记 ✅ DONE 并 commit。
