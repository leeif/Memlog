import type { Readable } from "node:stream";

import { runManagedHookCommand } from "@memoryforhuman/adapters/hook-runner.js";
import "@memoryforhuman/adapters/normalize.js";
import { hasSource } from "@memoryforhuman/core";
import { isJsonRecord } from "@memoryforhuman/daemon/routes/ingest.js";
import { createStorage } from "@memoryforhuman/storage";
import { daemonUrl } from "./daemon.js";

export interface RunIngestCommandOptions {
  appDir: string;
  argv: string[];
  stdin: Readable;
  env?: Record<string, string | undefined>;
}

export interface RunIngestCommandResult {
  ok: boolean;
  delivered?: boolean;
  sourceAgentShouldContinue?: boolean;
  rawEventId?: string;
  rawMemoryIds?: string[];
  error?: string;
}

const DEFAULT_DAEMON_TIMEOUT_MS = 750;

export async function runIngestCommand(options: RunIngestCommandOptions): Promise<RunIngestCommandResult> {
  const sourceName = readOptionValue(options.argv, "--source");
  const eventJson = readOptionValue(options.argv, "--event-json");

  if (!sourceName || eventJson !== "-") {
    return { ok: false, error: "invalid_arguments" };
  }

  const source = sourceName;

  if (!hasSource(source)) {
    return { ok: false, error: "unsupported_source" };
  }

  const rawInput = await readAll(options.stdin);
  const parsed = JSON.parse(rawInput) as unknown;

  if (!isJsonRecord(parsed)) {
    return { ok: false, error: "invalid_json" };
  }

  const failOpen = !options.argv.includes("--no-fail-open");

  const result = await runManagedHookCommand({
    source,
    eventJson: rawInput,
    daemonUrl: daemonUrl(`/api/ingest/${source}`, options.env),
    daemonTimeoutMs: DEFAULT_DAEMON_TIMEOUT_MS,
    failOpen,
  });

  if (failOpen && !result.delivered) {
    const storage = createStorage({ appDir: options.appDir });
    await storage.enqueueSpool(source, parsed);
  }

  return result;
}

function readOptionValue(argv: string[], name: string): string | undefined {
  const index = argv.indexOf(name);
  return index >= 0 ? argv[index + 1] : undefined;
}

async function readAll(stream: Readable): Promise<string> {
  const chunks: Buffer[] = [];

  for await (const chunk of stream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
  }

  return Buffer.concat(chunks).toString("utf8");
}
