import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { createStorage } from "../../storage/src/index.js";
import { createDaemonServer } from "../src/server.js";

async function createTempAppDir(): Promise<string> {
  return mkdtemp(join(tmpdir(), "memoryforhuman-daemon-"));
}

describe("daemon ingest API", () => {
  it("stores a valid Claude Code ingest request and returns a raw event ID", async () => {
    const storage = createStorage({ appDir: await createTempAppDir() });
    const server = createDaemonServer({ storage });

    const response = await server.inject({
      method: "POST",
      url: "/api/ingest/claude-code",
      payload: { eventId: "evt-http-1", sessionId: "s1" },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ ok: true, rawEventId: expect.any(String) });
    expect(storage.countRows("raw_events")).toBe(1);
  });

  it("normalizes ingested events into messages and provenance for journal generation", async () => {
    const storage = createStorage({ appDir: await createTempAppDir() });
    const server = createDaemonServer({ storage });

    const response = await server.inject({
      method: "POST",
      url: "/api/ingest/claude-code",
      payload: {
        eventId: "evt-normalized-http",
        sessionId: "s-normalized-http",
        conversationId: "c-normalized-http",
        actor: "human",
        content: "This daemon-ingested event should reach the journal pipeline.",
        occurredAt: "2026-05-19T02:03:04.000Z",
      },
    });

    const messages = storage.listMessagesForDate("2026-05-19");

    expect(response.statusCode).toBe(200);
    expect(messages).toHaveLength(1);
    expect(messages[0]).toMatchObject({
      id: "msg-claude-code-evt-normalized-http",
      rawEventId: "raw-claude-code-evt-normalized-http",
      content: "This daemon-ingested event should reach the journal pipeline.",
      provenance: {
        id: "prov-claude-code-evt-normalized-http",
        rawEventId: "raw-claude-code-evt-normalized-http",
      },
    });
  });

  it("rejects unsupported sources without writing raw events", async () => {
    const storage = createStorage({ appDir: await createTempAppDir() });
    const server = createDaemonServer({ storage });

    const response = await server.inject({
      method: "POST",
      url: "/api/ingest/unknown-agent",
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
      url: "/api/ingest/claude-code",
      headers: { "content-type": "application/json" },
      payload: "{bad",
    });

    expect(malformed.statusCode).toBe(400);

    const valid = await server.inject({
      method: "POST",
      url: "/api/ingest/claude-code",
      payload: { eventId: "evt-http-2", sessionId: "s2" },
    });

    expect(valid.statusCode).toBe(200);
    expect(storage.countRows("raw_events")).toBe(1);
  });
});
