import type { Readable } from "node:stream";

import { runManagedHookCommand } from "../../../adapters/src/hook-runner.js";
import { ingestPayload, isJsonRecord, parseSource } from "../../../daemon/src/routes/ingest.js";
import { createStorage } from "../../../storage/src/index.js";

export interface RunIngestCommandOptions {
  appDir: string;
  argv: string[];
  stdin: Readable;
}

export interface RunIngestCommandResult {
  ok: boolean;
  delivered?: boolean;
  sourceAgentShouldContinue?: boolean;
  rawEventId?: string;
  rawMemoryIds?: string[];
  error?: string;
}

export async function runIngestCommand(options: RunIngestCommandOptions): Promise<RunIngestCommandResult> {
  const sourceName = readOptionValue(options.argv, "--source");
  const eventJson = readOptionValue(options.argv, "--event-json");

  if (!sourceName || eventJson !== "-") {
    return { ok: false, error: "invalid_arguments" };
  }

  const source = parseSource(sourceName);

  if (!source) {
    return { ok: false, error: "unsupported_source" };
  }

  const rawInput = await readAll(options.stdin);
  const parsed = JSON.parse(rawInput) as unknown;

  if (!isJsonRecord(parsed)) {
    return { ok: false, error: "invalid_json" };
  }

  const daemonTimeoutMs = readPositiveIntegerOption(options.argv, "--daemon-timeout-ms");
  const failOpen = options.argv.includes("--fail-open");

  if (daemonTimeoutMs !== undefined) {
    const result = await runManagedHookCommand({
      source,
      eventJson: rawInput,
      daemonUrl: `http://127.0.0.1:39397/api/ingest/${source}`,
      daemonTimeoutMs,
      failOpen,
    });

    if (failOpen && !result.delivered) {
      const storage = createStorage({ appDir: options.appDir });
      await storage.enqueueSpool(source, parsed);
    }

    return result;
  }

  const storage = createStorage({ appDir: options.appDir });
  const result = await ingestPayload(storage, source, parsed);

  return { ok: true, rawMemoryIds: result.rawMemoryIds };
}

function readOptionValue(argv: string[], name: string): string | undefined {
  const index = argv.indexOf(name);
  return index >= 0 ? argv[index + 1] : undefined;
}

function readPositiveIntegerOption(argv: string[], name: string): number | undefined {
  const value = readOptionValue(argv, name);
  if (!value) {
    return undefined;
  }

  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
}

async function readAll(stream: Readable): Promise<string> {
  const chunks: Buffer[] = [];

  for await (const chunk of stream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
  }

  return Buffer.concat(chunks).toString("utf8");
}
