---
title: Contract — Ingest 边界重构 + File Source 解锁
date: 2026-05-23
plan: 2026-05-23-ingest-refactor-file-source-easyharness.md
---

# Contract

## Task 1: ✅ DONE — 删除未使用的 SQLite memory model

### Acceptance Criteria
- [x] AC-1.1: `grep -RnE "RawEventSchema|MessageSchema|ConversationSchema|ProvenanceLinkSchema|SessionDigestSchema|JournalEntrySchema" packages/` 零命中。
- [x] AC-1.2: `grep -RnE "\\b(RawEvent|ProvenanceLink|SessionDigest|JournalEntry|storeRawEvent|getProvenanceLink)\\b" packages/ --include="*.ts"` 零命中。
- [x] AC-1.3: `packages/core/src/domain.ts` 仍导出 `RawMemorySchema`、`TagFrontmatterSchema`、`TagAliasFileSchema`、`DigestSchema` 与对应 type。
- [x] AC-1.4: 文件 `packages/adapters/src/open-source.ts`、`packages/daemon/src/routes/open.ts`、`packages/daemon/src/routes/journals.ts`、`packages/daemon/test/open.test.ts`、`packages/daemon/test/journals.test.ts` 不存在。
- [x] AC-1.5: `packages/daemon/src/server.ts` 不包含 `/api/provenance/` 与 `/api/journals/` 路径字面量。
- [x] AC-1.6: `pnpm typecheck` 退出码为 0。
- [x] AC-1.7: `pnpm test` 全绿，无 skipped 用例增加。

### Architectural Constraints
- 不得用 `// @deprecated` 等方式留存被删除 schema；必须物理删除。
- 不得在删除过程中引入新的 schema 抽象。

### Regression Guard
- `RawMemory` ingest → dream → tag → digest 现有流程的测试用例必须仍然通过（`packages/memory/test/dreaming.test.ts` 等）。

### Complexity: medium

---

## Task 2: ✅ DONE — workspace package.json + 跨包 import 规范化

### Acceptance Criteria
- [x] AC-2.1: `packages/{core,storage,llm,memory,adapters,daemon,cli}/package.json` 全部存在；前 6 个 `name` 为 `@memoryforhuman/<pkg>`。
- [x] AC-2.2: 每个 package.json 的 `main` 与 `types` 字段存在且指向真实文件。
- [x] AC-2.3: `grep -RnE "from ['\"]\\.\\./\\.\\./[a-z]+/src/" packages/ --include="*.ts"` 零命中。
- [x] AC-2.4: 所有跨包 import 形如 `from "@memoryforhuman/<pkg>"`，可通过 `grep -RnE "from ['\"]@memoryforhuman/" packages/ --include="*.ts"` 看到 ≥10 条。
- [x] AC-2.5: `pnpm install` 成功，`node_modules/@memoryforhuman/<pkg>` 为 workspace symlink。
- [x] AC-2.6: `pnpm typecheck` 与 `pnpm test` 退出码 0。

### Architectural Constraints
- 不得使用 tsconfig `paths` 实现跨包别名（必须走真正的 workspace 解析）。
- 不得在 cli 之外的 package 添加 `bin` 字段。

### Regression Guard
- `pnpm --filter memoryforhuman build` 仍能产出 `packages/cli/dist/entry.js`。

### Complexity: medium

---

## Task 3: ✅ DONE — 拆分 storage god module

### Acceptance Criteria
- [x] AC-3.1: 存在文件 `packages/storage/src/{raw,sqlite,spool,tags,blob}.ts`，每个文件 ≤ 400 行。
- [x] AC-3.2: `packages/storage/src/index.ts` ≤ 100 行，且只包含 re-export 与组装代码（不包含具体业务逻辑函数体）。
- [x] AC-3.3: 外部 import `from "@memoryforhuman/storage"` 仍能拿到 `appendRawMemory`、`listRawMemoryIndexAfter`、`readRawMemoriesFromIndex`、`drainSpool`、`enqueueSpool`、`readWatermark`、`writeWatermark`、`upsertTagStats`、`getTagStats`、`listTagStats`、`recordSourceHealth`、`getSourceHealth`、`listSourceHealth`、`putBlob`、`getBlob` 等原有公开 API（注：`readTag`/`writeTag` 不存在于现有 storage 表面，已通过 memory 包内部实现）。
- [x] AC-3.4: `blob.ts` 导出 `putBlob(content: string | Buffer): Promise<{ref: string, sha256: string, bytes: number}>` 与 `getBlob(ref: string): Promise<Buffer>`；同 sha256 重复 putBlob 返回相同 ref 且不重复落盘（`packages/storage/test/blob.test.ts` 校验）。
- [x] AC-3.5: `pnpm test` 全绿（188 passed）。

### Architectural Constraints
- [x] `raw.ts` 不 import `better-sqlite3`。
- [x] `sqlite.ts` 不读写 NDJSON shard 文件。
- [x] `index.ts` 不直接 `fs.writeFile` 或执行 SQL（仅组装 façade）。

### Regression Guard
- 现有 dreaming pipeline 测试（read closed shard → write tag → build digest）全部通过。

### Complexity: complex

---

## Task 4: ✅ DONE — Source registry

### Acceptance Criteria
- [x] AC-4.1: `packages/core/src/source-registry.ts` 导出 `registerSource`、`getSource`、`listSources`、`hasSource`、`clearRegistry`（仅测试用）。
- [x] AC-4.2: `registerSource` 同 id 重复注册抛 `Error("source already registered: <id>")`。
- [x] AC-4.3: `getSource(unknownId)` 返回 `undefined`（不抛）。
- [x] AC-4.4: `core/src/domain.ts` 的 `SourceSchema` 改为 `z.string().min(1)`；并提供 `SourceIdSchema = z.string().min(1).refine(hasSource, ...)` 用于已注册 source 校验。
- [x] AC-4.5: 单测覆盖：注册成功、重复抛错、未知 source 校验失败（`packages/core/test/source-registry.test.ts`）。

### Architectural Constraints
- registry 必须是模块单例，禁止暴露可变全局变量（仅通过函数 API 修改）。
- `core` 不得 import `adapters`/`storage`/`daemon`（避免循环依赖）。

### Complexity: medium

---

## Task 5: ✅ DONE — MemorySource + HookInstaller 接口

### Acceptance Criteria
- [x] AC-5.1: `packages/adapters/src/memory-source.ts` 导出 `interface MemorySource { id: string; normalize(payload, ctx): RawMemory[] | Promise<RawMemory[]>; idempotencyKey?(payload): string | undefined; }`。
- [x] AC-5.2: `packages/adapters/src/hook-installer.ts` 导出 `interface HookInstaller { id; install(); uninstall(); status(); }`。
- [x] AC-5.3: `packages/adapters/src/sources/opencode-source.ts` `export default` 一个 `MemorySource`，`id === "opencode"`，包含原 normalize 逻辑；模块顶层调用 `registerSource(opencodeSource)`。
- [x] AC-5.4: `packages/adapters/src/normalize.ts` 不包含字符串 `"opencode"` 字面量比较；通过 `getSource(sourceId)` 派发。
- [ ] AC-5.5: ⚠️ DEFERRED — 旧 `HookAdapter` 类型保留为 install-side legacy（仅在 `packages/adapters/src/index.ts` 的 hooks 安装管道使用）；不是独立 source 派发路径，但尚未折叠为 `MemorySource & Partial<HookInstaller>` 合成类型。安全移除需在 Task 7 之后随 hook install 系统重写一并完成。
- [x] AC-5.6: 单测：注册 opencode 后通过 `normalizeSourcePayload("opencode", payload)` 与直接调 `opencodeSource.normalize(payload, {})` 一致（`packages/adapters/test/memory-source.test.ts`）。

### Architectural Constraints
- `MemorySource.normalize` 必须是纯函数（除 ctx 提供的 IO，不得直接读写文件/调用网络）。
- `sources/*.ts` 每个文件 `export default` 必须是 `MemorySource`。

### Regression Guard
- 现有 opencode 端到端测试（hook payload → raw memory）必须通过。

### Complexity: complex

---

## Task 6: ✅ DONE — Daemon ingest 路由走 registry

### Acceptance Criteria
- [x] AC-6.1: `packages/daemon/src/routes/ingest.ts` 不再包含 `"opencode"` 字面量。
- [x] AC-6.2: 路由对未注册 source 返回 HTTP 404，body 包含 `{"error":"unknown_source","source":"<id>"}`。
- [x] AC-6.3: 路由对已注册 source 返回 HTTP 200，body 包含 `{"raws_appended": <number>}`。
- [x] AC-6.4: daemon 启动后 `GET /api/sources` 返回的列表与 `listSources()` 一致。
- [x] AC-6.5: 集成测试：POST `/api/ingest/opencode` 成功；POST `/api/ingest/nonexistent` 返回 404。

### Regression Guard
- CLI 走 hook-runner 的现有 ingest 路径仍能成功（`adapters/src/hook-runner.ts` 行为不变）。

### Complexity: simple

---

## Task 7: ✅ DONE — `file` MemorySource + CLI `ingest file <path>`

### Acceptance Criteria
- [x] AC-7.1: `packages/adapters/src/sources/file.ts` `export default` 一个 `MemorySource`，`id === "file"`；模块顶层注册到 registry。
- [x] AC-7.2: `normalize({path, content, mime})` 对 `.md` 与 `.txt` 返回长度为 1 的 `RawMemory[]`；其它后缀返回 `[]` 且通过 ctx 报 unsupported（实现可选 throw 或 ctx.warn）。
- [x] AC-7.3: 返回的 RawMemory 满足：`actor === "file"`、`kind === "document"`、`content_ref` 指向通过 `putBlob` 写入的 blob、`meta.path` 等于输入 path、`meta.sha256` 等于内容 sha256、`source === "file"`。
- [x] AC-7.4: `idempotencyKey({content})` 返回 `"file:" + sha256(content)`。
- [x] AC-7.5: CLI 子命令 `memoryforhuman ingest file <path>`：
  - 文件不存在 → 退出码 2，stderr 包含 `not found`。
  - 不支持的后缀 → 退出码 3，stderr 包含 `unsupported`。
  - 首次 ingest → 退出码 0，stdout 为合法 JSON 且 `status === "ingested"`，包含 `raw_id`、`sha256`。
  - 重复 ingest 同一文件 → 退出码 0，stdout `status === "skipped"`，`sha256` 一致，无新 raw 写入（NDJSON shard 行数不增）。
- [x] AC-7.6: CLI 命令**不**通过 HTTP；直接调用 `MemorySource.normalize` + `storage.appendRawMemory`。grep CLI 命令实现确认无 `fetch`/`http`/`hook-runner`。
- [x] AC-7.7: 后续 `memoryforhuman dream --once` 能消费这些 raw，且在 `tags/` 下生成至少 1 个新 tag md（由 dreaming pipeline 决定主题）。

### Architectural Constraints
- 不得在 `adapters/sources/file.ts` 内直接 `fs.readFile`；读取由 CLI 命令层完成后作为 payload 传入 normalize（保持 normalize 纯函数性）。
- 不得为 file source 新增独立 storage 接口；必须复用 `blob.ts`。

### Regression Guard
- opencode ingest 链路（hook → daemon → storage）不受影响，原有测试全通过。

### Complexity: complex
