# Task C2 evidence

## `pnpm build`

```text
> memoryforhuman-workspace@0.0.0 build /Users/liyifan/Documents/Github/memoryforhuman
> pnpm --filter memoryforhuman build

> memoryforhuman@0.0.0 build /Users/liyifan/Documents/Github/memoryforhuman/packages/cli
> tsdown

[tsdown] entry: src/entry.ts, src/commands/daemon-child.ts
[tsdown] dist/entry.js
[tsdown] dist/daemon-child.js
[tsdown] Build complete
```

## `pnpm test packages/cli/test/daemon.test.ts`

```text
Test Files  1 passed (1)
Tests       4 passed (4)
```

Covered scenarios:
- full lifecycle
- second start returns `already_running`
- status when stopped
- stale PID respawn

## `pnpm test`

```text
Test Files  20 passed (20)
Tests       65 passed (65)
```

## Manual lifecycle QA

Command:

```bash
TESTDIR=$(mktemp -d)
node packages/cli/memoryforhuman.mjs daemon start --app-dir "$TESTDIR"
sleep 2
test -f "$TESTDIR/daemon.pid"
curl -sf http://127.0.0.1:39397/api/status
node packages/cli/memoryforhuman.mjs daemon status --app-dir "$TESTDIR"
node packages/cli/memoryforhuman.mjs daemon stop --app-dir "$TESTDIR"
test ! -f "$TESTDIR/daemon.pid"
! curl -sf http://127.0.0.1:39397/api/status
```

Observed output:

```text
started pid=95849
{"status":"ok"}running pid=95849 port=39397
stopped
```

## Manual already-running QA

```text
started pid=95189
already_running
stopped
```

## Manual stopped-status QA

```text
stopped
```

## `pnpm typecheck`

```text
> memoryforhuman-workspace@0.0.0 typecheck /Users/liyifan/Documents/Github/memoryforhuman
> tsc -p tsconfig.base.json --noEmit
```
