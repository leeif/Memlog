import type { Readable } from "node:stream";

import { ingestPayload, isJsonRecord, parseSource } from "../../../daemon/src/routes/ingest.js";
import { createStorage } from "../../../storage/src/index.js";

export interface RunIngestCommandOptions {
  appDir: string;
  argv: string[];
  stdin: Readable;
}

export interface RunIngestCommandResult {
  ok: boolean;
  rawEventId?: string;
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

  const storage = createStorage({ appDir: options.appDir });
  const result = await ingestPayload(storage, source, parsed);

  return { ok: true, rawEventId: result.rawEventId };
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
