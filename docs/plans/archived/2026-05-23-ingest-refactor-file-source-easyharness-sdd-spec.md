---
title: SDD Spec — Ingest 边界重构 + File Source 解锁
date: 2026-05-23
plan: 2026-05-23-ingest-refactor-file-source-easyharness.md
contract: 2026-05-23-ingest-refactor-file-source-easyharness-contract.md
---

# SDD Test Scenarios

## Task 1: 删除未使用的 SQLite memory model

### Scenario 1.1: schema 物理删除
- **Given**: 当前 `packages/core/src/domain.ts` 包含 `RawEventSchema` 等 6 个 schema
- **When**: 执行 `grep -RnE "RawEventSchema|MessageSchema|ConversationSchema|ProvenanceLinkSchema|SessionDigestSchema|JournalEntrySchema" packages/`
- **Then**: 退出码为 1（无命中）
- **Verification method**: shell grep

### Scenario 1.2: RawMemory 保留并可用
- **Given**: 删除完成后的 domain.ts
- **When**: `import { RawMemorySchema, TagFrontmatterSchema, DigestSchema } from "@memoryforhuman/core"`
- **Then**: 编译通过，运行时三者均为 ZodObject 实例
- **Verification method**: unit test (`packages/core/test/domain.test.ts`)

### Scenario 1.3: 全量测试通过
- **Given**: 删除完成
- **When**: 执行 `pnpm test`
- **Then**: 退出码 0；skipped 用例数 ≤ 改动前数量
- **Verification method**: CI test run

---

## Task 2: workspace package.json + 跨包 import 规范化

### Scenario 2.1: pnpm install 建立 symlink
- **Given**: 7 个 package.json 全部存在
- **When**: 在 repo 根执行 `pnpm install`
- **Then**: `ls -la node_modules/@memoryforhuman/llm` 显示为 symlink，指向 `packages/llm`
- **Verification method**: shell

### Scenario 2.2: 相对路径 import 已清除
- **Given**: 重构完成
- **When**: `grep -RnE "from ['\"]\\.\\./\\.\\./[a-z]+/src/" packages/ --include="*.ts"`
- **Then**: 退出码 1（无命中）
- **Verification method**: shell grep

### Scenario 2.3: typecheck 通过
- **When**: `pnpm typecheck`
- **Then**: 退出码 0
- **Verification method**: shell

---

## Task 3: storage 拆分

### Scenario 3.1: 模块体积约束
- **Given**: 拆分完成
- **When**: `wc -l packages/storage/src/index.ts`
- **Then**: 第一列数字 ≤ 100
- **Verification method**: shell

### Scenario 3.2: 公开 API 兼容
- **Given**: 已重构
- **When**: 在测试中 `import { appendRawMemory, readClosedShards, drainSpool, putBlob } from "@memoryforhuman/storage"`
- **Then**: 全部解析成功且为 function
- **Verification method**: unit test

### Scenario 3.3: blob 幂等
- **Given**: 空的 blob 目录
- **When**: `putBlob("hello")` 调用两次
- **Then**: 两次返回 `ref` 与 `sha256` 完全相同；blob 目录下只有 1 个文件
- **Verification method**: unit test (`packages/storage/test/blob.test.ts`)

### Scenario 3.4: 模块边界
- **When**: `grep -n "better-sqlite3" packages/storage/src/raw.ts` 与 `grep -nE "shards/|\\.ndjson" packages/storage/src/sqlite.ts`
- **Then**: 两个 grep 均无命中
- **Verification method**: shell grep

---

## Task 4: Source registry

### Scenario 4.1: 注册并查找
- **Given**: `clearRegistry()` 后的空 registry
- **When**: `registerSource({id: "foo", normalize: () => []})` 然后 `getSource("foo")`
- **Then**: 返回的对象 `id === "foo"`
- **Verification method**: unit test

### Scenario 4.2: 重复注册抛错
- **When**: 对同一 id 调用两次 `registerSource`
- **Then**: 第二次抛 `Error`，message 匹配 `/source already registered: foo/`
- **Verification method**: unit test

### Scenario 4.3: 未知 source 返回 undefined
- **When**: `getSource("does-not-exist")`
- **Then**: 返回 `undefined`，不抛
- **Verification method**: unit test

### Scenario 4.4: SourceSchema 不再为 enum
- **When**: 读 `packages/core/src/domain.ts`
- **Then**: 包含 `z.string()` 形式的 source 定义；不包含 `z.enum([` 紧跟若干 source id 字面量的代码
- **Verification method**: code review + grep

---

## Task 5: MemorySource + HookInstaller

### Scenario 5.1: opencode 自注册
- **Given**: 测试启动时 `clearRegistry()` 后 `import "@memoryforhuman/adapters/sources/opencode"`
- **When**: `getSource("opencode")`
- **Then**: 返回值非 undefined，`id === "opencode"`
- **Verification method**: unit test

### Scenario 5.2: opencode normalize 等价旧实现
- **Given**: 一个真实的 opencode hook payload fixture
- **When**: 分别调用旧 `normalizeSourcePayload("opencode", payload)`（删除前 snapshot 结果）与新 `getSource("opencode").normalize(payload, ctx)`
- **Then**: 两者结果在去除 `id`（ULID 不稳定）后 deep equal
- **Verification method**: unit test with golden fixture

### Scenario 5.3: normalize.ts 无 "opencode" 字面量
- **When**: `grep -n '"opencode"' packages/adapters/src/normalize.ts`
- **Then**: 退出码 1（无命中）
- **Verification method**: shell grep

---

## Task 6: Daemon ingest 路由 registry 化

### Scenario 6.1: 已知 source 200
- **Given**: daemon 启动，opencode 已注册
- **When**: `POST /api/ingest/opencode` 带合法 payload
- **Then**: 状态 200，body JSON `raws_appended >= 1`
- **Verification method**: integration test (fastify inject)

### Scenario 6.2: 未知 source 404
- **Given**: daemon 启动，无 `mystery` source
- **When**: `POST /api/ingest/mystery` 带任意 payload
- **Then**: 状态 404，body JSON `{error: "unknown_source", source: "mystery"}`
- **Verification method**: integration test

### Scenario 6.3: /api/sources 列表
- **When**: `GET /api/sources`
- **Then**: body 为数组，至少包含 `"opencode"` 与 `"file"`（Task 7 完成后）
- **Verification method**: integration test

### Scenario 6.4: 路由无 opencode 硬编码
- **When**: `grep -n '"opencode"' packages/daemon/src/routes/ingest.ts`
- **Then**: 退出码 1
- **Verification method**: shell grep

---

## Task 7: file MemorySource + CLI `ingest file`

### Scenario 7.1: 首次 ingest .md 成功
- **Given**: 临时目录写入 `/tmp/note.md` 内容 `# hello\nworld`
- **When**: 运行 `memoryforhuman ingest file /tmp/note.md`
- **Then**: 退出码 0；stdout 是合法 JSON：`{status: "ingested", raw_id: <ulid>, sha256: <hex64>}`；`raw shard` NDJSON 行数 +1；blob 目录多 1 个文件
- **Verification method**: integration test (spawn CLI, tmp $MFH_HOME)

### Scenario 7.2: 重复 ingest 同文件 skipped
- **Given**: 已成功 ingest 过 `/tmp/note.md`
- **When**: 再次运行同命令
- **Then**: 退出码 0；stdout `{status: "skipped", sha256: <same>}`；shard 行数不变；blob 数量不变
- **Verification method**: integration test

### Scenario 7.3: 文件不存在
- **When**: `memoryforhuman ingest file /tmp/does-not-exist.md`
- **Then**: 退出码 2；stderr 包含子串 `not found`
- **Verification method**: integration test

### Scenario 7.4: 不支持的后缀
- **Given**: `/tmp/foo.pdf` 存在
- **When**: `memoryforhuman ingest file /tmp/foo.pdf`
- **Then**: 退出码 3；stderr 包含子串 `unsupported`
- **Verification method**: integration test

### Scenario 7.5: 不走 HTTP
- **When**: `grep -nE "fetch\\(|http\\.|hook-runner" packages/cli/src/commands/ingest.ts` 在 `file` 子命令实现块内
- **Then**: 无命中（HTTP 仅在其它子命令中使用）
- **Verification method**: code review + grep

### Scenario 7.6: 后续 dream 能消费 file raw
- **Given**: 已 ingest 5 个不同 .md 文件
- **When**: `memoryforhuman dream --once`
- **Then**: 退出码 0；`$MFH_HOME/tags/` 下至少 1 个新 .md 出现，且某条 entry 的 `sources` 数组包含 file source 的 raw_id
- **Verification method**: integration test

### Scenario 7.7: normalize 纯函数
- **When**: 调用 `getSource("file").normalize({path: "x.md", content: "hi", mime: "text/markdown"}, ctx)`
- **Then**: 不发生任何 `fs` 读写（mock fs，监测无调用）
- **Verification method**: unit test with mocked fs
