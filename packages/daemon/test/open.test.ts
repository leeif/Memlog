import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { createStorage } from "../../storage/src/index.js";
import { createDaemonServer } from "../src/server.js";

async function createTempAppDir(): Promise<string> {
  return mkdtemp(join(tmpdir(), "memoryforhuman-open-"));
}

describe("daemon source-open route", () => {
  it("returns source-open actions from stored provenance only", async () => {
    const appDir = await createTempAppDir();
    const storage = createStorage({ appDir });
    await storage.storeRawEvent({
      id: "raw-open",
      source: "claude-code",
      eventId: "evt-open",
      sessionId: "s-open",
      occurredAt: "2026-05-19T00:00:00.000Z",
      payload: { content: "open me" },
      status: "captured",
      metadata: {},
    }, {
      normalized: {
        conversation: {
          id: "c-open",
          source: "claude-code",
          sessionId: "s-open",
          startedAt: "2026-05-19T00:00:00.000Z",
          messageIds: ["m-open"],
          metadata: {},
        },
        messages: [
          {
            id: "m-open",
            conversationId: "c-open",
            source: "claude-code",
            sessionId: "s-open",
            actor: "agent",
            content: "open me",
            occurredAt: "2026-05-19T00:00:00.000Z",
            rawEventId: "raw-open",
            provenance: {
              id: "p-open",
              source: "claude-code",
              sessionId: "s-open",
              rawEventId: "raw-open",
              messageId: "m-open",
              transcriptPath: "/tmp/claude.jsonl",
              metadata: {},
            },
            metadata: {},
          },
        ],
        provenanceLinks: [
          {
            id: "p-open",
            source: "claude-code",
            sessionId: "s-open",
            rawEventId: "raw-open",
            messageId: "m-open",
            transcriptPath: "/tmp/claude.jsonl",
            metadata: {},
          },
        ],
      },
    });
    const server = createDaemonServer({ storage, appDir });

    const response = await server.inject({ method: "GET", url: "/api/provenance/p-open/open" });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ status: "open_available", command: "open", args: ["/tmp/claude.jsonl"] });
  });
});
