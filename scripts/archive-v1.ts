#!/usr/bin/env node
import { existsSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

interface ArchiveResult {
  readonly status: "archived" | "noop";
  readonly originalPath: string;
  readonly archivePath?: string;
  readonly message: string;
}

function resolveAppDir(env: NodeJS.ProcessEnv): string {
  const explicit = env.MEMORYFORHUMAN_APP_DIR;
  if (explicit && explicit.length > 0) {
    return resolve(explicit);
  }
  return join(homedir(), ".memoryforhuman");
}

function isoTimestampNoColons(now: Date): string {
  return now.toISOString().replace(/[:.]/g, "-");
}

export function archiveV1AppDir(
  env: NodeJS.ProcessEnv = process.env,
  now: Date = new Date(),
): ArchiveResult {
  const appDir = resolveAppDir(env);

  if (!existsSync(appDir)) {
    return {
      status: "noop",
      originalPath: appDir,
      message: `no v1 data found at ${appDir}`,
    };
  }

  const archivePath = `${appDir}.v1-archive-${isoTimestampNoColons(now)}`;
  renameSync(appDir, archivePath);

  const readmePath = join(archivePath, "ARCHIVE_README.md");
  const readmeBody = `# v1 Archive

This directory contains data from the legacy Memory for Human v1 substrate
(raw JSONL, tag markdown frontmatter, dreaming state, etc.).

It was renamed automatically by \`scripts/archive-v1.ts\` because the
project pivoted to a tag-first SQLite-backed v2 design. v1 code paths no
longer read from this location.

The pivot design lives at:

\`docs/brainstorms/2026-05-25-pivot-tag-first-memory-system-design.md\`

If you need any of this data later, you can copy individual files out of
this archive. Nothing in the v2 system will read it back automatically.
`;
  writeFileSync(readmePath, readmeBody, "utf8");

  return {
    status: "archived",
    originalPath: appDir,
    archivePath,
    message: `archived v1 data to ${archivePath}`,
  };
}

function main(): void {
  try {
    const result = archiveV1AppDir();
    process.stdout.write(`${result.message}\n`);
    process.exit(0);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    process.stderr.write(`archive-v1 failed: ${message}\n`);
    process.exit(1);
  }
}

// Auto-run only when invoked as the program entry; tests import without side effects.
const entry = process.argv[1];
if (entry && (entry.endsWith("archive-v1.ts") || entry.endsWith("archive-v1.js"))) {
  main();
}
