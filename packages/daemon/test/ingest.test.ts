import { mkdtemp, readFile, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { createStorage } from "../../storage/src/index.js";
import { createDaemonServer } from "../src/server.js";
import type { Logger } from "../../core/src/index.js";

async function createTempAppDir(): Promise<string> {
  return mkdtemp(join(tmpdir(), "memoryforhuman-daemon-"));
}

describe("daemon ingest API", () => {
  it("writes an info log for successful OpenCode ingest", async () => {
    const appDir = await createTempAppDir();
    const storage = createStorage({ appDir });
    const messages: string[] = [];
    const logger = memoryLogger(messages);
    const server = createDaemonServer({ storage, logger });

    const response = await server.inject({
      method: "POST",
      url: "/api/ingest/opencode",
      payload: {
        event: "session.updated",
        input: {
          sessionID: "s-log",
          messages: [{ id: "m-log", role: "user", parts: [{ type: "text", text: "log me" }] }],
        },
      },
    });

    expect(response.statusCode).toBe(200);
    expect(messages.join("\n")).toContain("ingest source=opencode rawMemoryIds=raw-opencode-m-log count=1");
    expect(messages.join("\n")).toContain('rawPayload={"event":"session.updated","input":{"sessionID":"s-log","messages":[{"id":"m-log","role":"user","parts":[{"type":"text","text":"log me"}]}]}}');
  });

  it("rejects Claude Code ingest in OpenCode-only v1 mode", async () => {
    const storage = createStorage({ appDir: await createTempAppDir() });
    const server = createDaemonServer({ storage });

    const response = await server.inject({
      method: "POST",
      url: "/api/ingest/claude-code",
      payload: { eventId: "evt-http-1", sessionId: "s1" },
    });

    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({ ok: false, error: "unsupported_source" });
    expect(storage.countRows("raw_events")).toBe(0);
  });

  it("stores valid OpenCode ingest requests as raw JSONL memories", async () => {
    const appDir = await createTempAppDir();
    const storage = createStorage({ appDir });
    const server = createDaemonServer({ storage });

    const response = await server.inject({
      method: "POST",
      url: "/api/ingest/opencode",
      payload: {
        event: "session.updated",
        input: {
          sessionID: "s-opencode-raw",
          messages: [
            { id: "m-user", role: "user", time: { created: 1_779_235_200_000 }, parts: [{ type: "text", text: "human raw message" }] },
            { id: "m-agent", role: "assistant", time: { created: 1_779_235_201_000 }, parts: [{ type: "text", text: "agent raw message" }] },
          ],
        },
      },
    });

    const body = response.json() as { ok: boolean; rawMemoryIds: string[] };
    const rawFiles = (await readdir(join(appDir, "raw"))).filter((file) => file.endsWith(".jsonl"));
    expect(rawFiles).toHaveLength(1);
    const shard = await readFile(join(appDir, "raw", rawFiles[0]), "utf8");
    const rows = shard.trim().split("\n").map((line) => JSON.parse(line) as { content: string; actor: string });

    expect(response.statusCode).toBe(200);
    expect(body).toMatchObject({ ok: true, rawMemoryIds: [expect.any(String), expect.any(String)] });
    expect(rows).toMatchObject([
      { actor: "human", content: "human raw message" },
      { actor: "agent", content: "agent raw message" },
    ]);
  });

  it("does not write normalized messages for raw OpenCode ingest", async () => {
    const storage = createStorage({ appDir: await createTempAppDir() });
    const server = createDaemonServer({ storage });

    const response = await server.inject({
      method: "POST",
      url: "/api/ingest/opencode",
      payload: {
        event: "session.updated",
        input: {
          sessionID: "s-normalized-http",
          messages: [{ id: "m-user", role: "user", time: { created: 1_779_235_200_000 }, parts: [{ type: "text", text: "raw only" }] }],
        },
      },
    });

    const messages = storage.listMessagesForDate("2026-05-19");

    expect(response.statusCode).toBe(200);
    expect(messages).toEqual([]);
  });

  it("rejects unsupported sources without writing raw events", async () => {
    const storage = createStorage({ appDir: await createTempAppDir() });
    const server = createDaemonServer({ storage });

    const response = await server.inject({
      method: "POST",
      url: "/api/ingest/claude-code",
      payload: { eventId: "evt-bad" },
    });

    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({ ok: false, error: "unsupported_source" });
    expect(storage.countRows("raw_events")).toBe(0);
  });

  it("handles malformed JSON without crashing subsequent valid ingest", async () => {
    const storage = createStorage({ appDir: await createTempAppDir() });
    const server = createDaemonServer({ storage });

    const malformed = await server.inject({
      method: "POST",
      url: "/api/ingest/opencode",
      headers: { "content-type": "application/json" },
      payload: "{bad",
    });

    expect(malformed.statusCode).toBe(400);

    const valid = await server.inject({
      method: "POST",
      url: "/api/ingest/opencode",
      payload: {
        event: "session.updated",
        input: {
          sessionID: "s2",
          messages: [{ id: "m-user", role: "user", parts: [{ type: "text", text: "valid after malformed" }] }],
        },
      },
    });

    expect(valid.statusCode).toBe(200);
    expect((valid.json() as { rawMemoryIds: string[] }).rawMemoryIds).toHaveLength(1);
  });
});

function memoryLogger(messages: string[]): Logger {
  return {
    level: "info",
    debug: (...args) => messages.push(args.join(" ")),
    info: (...args) => messages.push(args.join(" ")),
    warn: (...args) => messages.push(args.join(" ")),
    error: (...args) => messages.push(args.join(" ")),
    filePath: () => "/tmp/memoryforhuman-test.log",
    close: async () => undefined,
  };
}
