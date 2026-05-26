import { readFileSync } from "node:fs";
import type { Readable } from "node:stream";
import {
  IngestResponseSchema,
  type IngestConversationRequest,
  type IngestFileRequest,
} from "@memoryforhuman/daemon";

export interface CliIO {
  stdin?: Readable;
  stdout: { write(s: string): unknown };
  stderr: { write(s: string): unknown };
  fetch?: typeof fetch;
  daemonUrl?: string;
}

function daemonUrl(io: CliIO): string {
  return io.daemonUrl ?? "http://127.0.0.1:39397";
}

async function postJson<T>(
  io: CliIO,
  path: string,
  body: unknown,
): Promise<{ ok: true; data: T } | { ok: false; status: number; text: string }> {
  const f = io.fetch ?? fetch;
  const res = await f(`${daemonUrl(io)}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    return { ok: false, status: res.status, text: await res.text() };
  }
  return { ok: true, data: (await res.json()) as T };
}

async function readStream(stream: Readable): Promise<string> {
  let out = "";
  for await (const chunk of stream) {
    out += typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8");
  }
  return out;
}

interface ParsedArgs {
  source?: string;
  file?: string;
  stdin?: boolean;
  occurredAt?: string;
}

function parseArgs(rest: string[]): ParsedArgs {
  const out: ParsedArgs = {};
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (a === "--source") out.source = rest[++i];
    else if (a === "--file") out.file = rest[++i];
    else if (a === "--stdin") out.stdin = true;
    else if (a === "--occurred-at") out.occurredAt = rest[++i];
  }
  return out;
}

export async function ingestCommand(rest: string[], io: CliIO): Promise<number> {
  const parsed = parseArgs(rest);
  if (!parsed.source) {
    io.stderr.write("memo ingest: --source is required\n");
    return 2;
  }

  if (parsed.file) {
    const content = readFileSync(parsed.file, "utf8");
    const body: IngestFileRequest = {
      source: parsed.source,
      path: parsed.file,
      content,
      ...(parsed.occurredAt ? { occurred_at: parsed.occurredAt } : {}),
    };
    const r = await postJson<unknown>(io, "/v2/ingest/file", body);
    if (!r.ok) {
      io.stderr.write(`HTTP ${r.status}: ${r.text}\n`);
      return 1;
    }
    const data = IngestResponseSchema.parse(r.data);
    for (const f of data.fragments) {
      io.stdout.write(`${f.id}\t${f.tagIds.join(",")}\n`);
    }
    return 0;
  }

  if (parsed.stdin && io.stdin) {
    const text = await readStream(io.stdin);
    const body: IngestConversationRequest = {
      source: parsed.source,
      messages: [{ speaker: "user", text: text.trim() || " " }],
      ...(parsed.occurredAt ? { occurred_at: parsed.occurredAt } : {}),
    };
    const r = await postJson<unknown>(io, "/v2/ingest/conversation", body);
    if (!r.ok) {
      io.stderr.write(`HTTP ${r.status}: ${r.text}\n`);
      return 1;
    }
    const data = IngestResponseSchema.parse(r.data);
    for (const f of data.fragments) {
      io.stdout.write(`${f.id}\t${f.tagIds.join(",")}\n`);
    }
    return 0;
  }

  io.stderr.write("memo ingest: either --file <path> or --stdin is required\n");
  return 2;
}
