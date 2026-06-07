import { readFileSync } from "node:fs";
import type { Readable } from "node:stream";
import { z } from "zod";
import {
  IngestResponseSchema,
  TagDetailResponseSchema,
  type IngestConversationRequest,
  type IngestFileRequest,
  type IngestResponse,
} from "@memlog/daemon";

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

async function resolveTagNames(
  io: CliIO,
  tagIds: number[],
): Promise<Map<number, string>> {
  const names = new Map<number, string>();
  const unique = [...new Set(tagIds)];
  const f = io.fetch ?? fetch;
  await Promise.all(
    unique.map(async (id) => {
      try {
        const res = await f(`${daemonUrl(io)}/v2/tags/${id}`);
        if (!res.ok) return;
        const detail = TagDetailResponseSchema.parse(await res.json());
        names.set(id, detail.tag.name);
      } catch {
        // Leave unresolved; caller falls back to the numeric id.
      }
    }),
  );
  return names;
}

async function printFragments(io: CliIO, data: IngestResponse): Promise<void> {
  const allTagIds = data.fragments.flatMap((f) => f.tagIds);
  const tagNames =
    allTagIds.length > 0 ? await resolveTagNames(io, allTagIds) : new Map<number, string>();

  data.fragments.forEach((fragment, index) => {
    if (index > 0) io.stdout.write("\n");
    const tags = fragment.tagIds
      .map((id) => tagNames.get(id) ?? String(id))
      .join(", ");
    io.stdout.write(`FragmentID: ${fragment.id}\n`);
    io.stdout.write(`Content: ${fragment.contentSummary}\n`);
    io.stdout.write(`Tags: ${tags}\n`);
  });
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
  eventJson?: string;
  occurredAt?: string;
}

function parseArgs(rest: string[]): ParsedArgs {
  const out: ParsedArgs = {};
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (a === "--source") out.source = rest[++i];
    else if (a === "--file") out.file = rest[++i];
    else if (a === "--stdin") out.stdin = true;
    else if (a === "--event-json") out.eventJson = rest[++i];
    else if (a === "--occurred-at") out.occurredAt = rest[++i];
  }
  return out;
}

const OpenCodeTextPartSchema = z.object({
  type: z.literal("text"),
  text: z.string(),
});

const OpenCodeMessageSchema = z.object({
  role: z.enum(["user", "assistant"]),
  parts: z.array(z.unknown()).optional(),
});

const OpenCodeEventPayloadSchema = z.object({
  input: z.object({
    sessionID: z.string().min(1),
    messages: z.array(z.unknown()).optional(),
  }),
});

function extractMessages(
  raw: unknown,
): Array<{ speaker: "user" | "assistant"; text: string }> {
  if (!Array.isArray(raw)) return [];
  const out: Array<{ speaker: "user" | "assistant"; text: string }> = [];
  for (const item of raw) {
    const msg = OpenCodeMessageSchema.safeParse(item);
    if (!msg.success) continue;
    const parts = msg.data.parts ?? [];
    let text = "";
    for (const part of parts) {
      const tp = OpenCodeTextPartSchema.safeParse(part);
      if (tp.success) text += tp.data.text;
    }
    text = text.trim();
    if (text.length === 0) continue;
    out.push({ speaker: msg.data.role, text });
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
    await printFragments(io, data);
    return 0;
  }

  if (parsed.stdin && io.stdin) {
    const text = await readStream(io.stdin);
    const body: IngestConversationRequest = {
      source: parsed.source,
      // FIXME: stdin is a json array of messages, not a single string.
      messages: [{ speaker: "user", text: text.trim() || " " }],
      ...(parsed.occurredAt ? { occurred_at: parsed.occurredAt } : {}),
    };
    const r = await postJson<unknown>(io, "/v2/ingest/conversation", body);
    if (!r.ok) {
      io.stderr.write(`HTTP ${r.status}: ${r.text}\n`);
      return 1;
    }
    const data = IngestResponseSchema.parse(r.data);
    await printFragments(io, data);
    return 0;
  }

  if (parsed.eventJson === "-" && io.stdin) {
    const text = await readStream(io.stdin);
    let raw: unknown;
    try {
      raw = JSON.parse(text);
    } catch {
      return 0;
    }
    const parsedEvent = OpenCodeEventPayloadSchema.safeParse(raw);
    if (!parsedEvent.success) return 0;
    const messages = extractMessages(parsedEvent.data.input.messages);
    if (messages.length === 0) return 0;
    const body: IngestConversationRequest = {
      source: parsed.source,
      sessionId: parsedEvent.data.input.sessionID,
      messages,
      ...(parsed.occurredAt ? { occurred_at: parsed.occurredAt } : {}),
    };
    const r = await postJson<unknown>(io, "/v2/ingest/conversation", body);
    if (!r.ok) {
      io.stderr.write(`HTTP ${r.status}: ${r.text}\n`);
      return 1;
    }
    const data = IngestResponseSchema.parse(r.data);
    await printFragments(io, data);
    return 0;
  }

  io.stderr.write("memo ingest: either --file <path> or --stdin is required\n");
  return 2;
}
