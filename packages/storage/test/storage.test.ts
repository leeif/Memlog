import { mkdtemp, readFile, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { createStorage } from "../src/index.js";
import type { NormalizedRecords } from "../src/index.js";

async function createTempAppDir(): Promise<string> {
  return mkdtemp(join(tmpdir(), "memoryforhuman-storage-"));
}

function rawEvent(overrides: Record<string, unknown> = {}) {
  return {
    id: "raw-cursor-1",
    source: "cursor",
    eventId: "evt-1",
    sessionId: "cursor-session-1",
    occurredAt: "2026-05-19T10:00:00.000Z",
    payload: {
      actor: "agent",
      content: "Cursor suggested a refactor.",
    },
    metadata: {
      transcriptPath: "/tmp/cursor.json",
    },
    status: "captured",
    ...overrides,
  };
}

describe("local storage", () => {
  it("stores a raw event as JSON before writing its SQLite index row", async () => {
    const storage = createStorage({ appDir: await createTempAppDir() });

    const result = await storage.storeRawEvent(rawEvent());
    const fileContents = JSON.parse(await readFile(result.payloadPath, "utf8"));
    const row = storage.getRawEvent(result.id);

    expect(result.payloadPath).toContain("raw-events/cursor/2026-05-19/");
    expect(fileContents.eventId).toBe("evt-1");
    expect(row).toMatchObject({
      id: result.id,
      source: "cursor",
      hash: result.hash,
      payloadPath: result.payloadPath,
      status: "captured",
    });
  });

  it("does not duplicate normalized records for repeated source/hash writes", async () => {
    const storage = createStorage({ appDir: await createTempAppDir() });
    const event = rawEvent();
    const normalized: NormalizedRecords = {
      conversation: {
        id: "conv-cursor-1",
        source: "cursor",
        sessionId: "cursor-session-1",
        startedAt: "2026-05-19T10:00:00.000Z",
        messageIds: ["msg-cursor-1"],
        metadata: {},
      },
      messages: [
        {
          id: "msg-cursor-1",
          conversationId: "conv-cursor-1",
          source: "cursor",
          sessionId: "cursor-session-1",
          actor: "agent",
          content: "Cursor suggested a refactor.",
          occurredAt: "2026-05-19T10:00:00.000Z",
          rawEventId: "raw-cursor-1",
          provenance: {
            id: "prov-cursor-1",
            source: "cursor",
            sessionId: "cursor-session-1",
            rawEventId: "raw-cursor-1",
            messageId: "msg-cursor-1",
            metadata: {},
          },
          metadata: {},
        },
      ],
      provenanceLinks: [
        {
          id: "prov-cursor-1",
          source: "cursor",
          sessionId: "cursor-session-1",
          rawEventId: "raw-cursor-1",
          messageId: "msg-cursor-1",
          metadata: {},
        },
      ],
    };

    await storage.storeRawEvent(event, { normalized });
    await storage.storeRawEvent(event, {
      normalized: {
        conversation: { ...normalized.conversation, id: "conv-cursor-duplicate" },
        messages: [
          {
            ...normalized.messages[0],
            id: "msg-cursor-duplicate",
            conversationId: "conv-cursor-duplicate",
            provenance: {
              ...normalized.messages[0].provenance,
              id: "prov-cursor-duplicate",
              messageId: "msg-cursor-duplicate",
            },
          },
        ],
        provenanceLinks: [
          {
            ...normalized.provenanceLinks[0],
            id: "prov-cursor-duplicate",
            messageId: "msg-cursor-duplicate",
          },
        ],
      },
    });

    expect(storage.countRows("conversations")).toBe(1);
    expect(storage.countRows("messages")).toBe(1);
    expect(storage.countRows("provenance_links")).toBe(1);
  });

  it("keeps malformed payload files when normalization fails and marks normalization_failed", async () => {
    const storage = createStorage({ appDir: await createTempAppDir() });

    const result = await storage.storeRawEvent(
      rawEvent({
        id: "raw-malformed-1",
        eventId: "evt-malformed-1",
        payload: { unexpectedShape: true },
      }),
      {
        normalize: () => {
          throw new Error("source payload missing message content");
        },
      },
    );

    await expect(stat(result.payloadPath)).resolves.toBeDefined();
    expect(storage.getRawEvent(result.id)?.status).toBe("normalization_failed");
  });

  it("traces a normalized message to one raw event and one provenance link", async () => {
    const storage = createStorage({ appDir: await createTempAppDir() });

    await storage.storeRawEvent(rawEvent({ source: "claude-code", id: "raw-claude-1", eventId: "evt-claude-1" }), {
      normalized: {
        conversation: {
          id: "conv-claude-1",
          source: "claude-code",
          sessionId: "cursor-session-1",
          startedAt: "2026-05-19T10:00:00.000Z",
          messageIds: ["msg-claude-1"],
          metadata: {},
        },
        messages: [
          {
            id: "msg-claude-1",
            conversationId: "conv-claude-1",
            source: "claude-code",
            sessionId: "cursor-session-1",
            actor: "agent",
            content: "Claude summarized transformer architecture.",
            occurredAt: "2026-05-19T10:00:00.000Z",
            rawEventId: "raw-claude-1",
            provenance: {
              id: "prov-claude-1",
              source: "claude-code",
              sessionId: "cursor-session-1",
              rawEventId: "raw-claude-1",
              messageId: "msg-claude-1",
              metadata: {},
            },
            metadata: {},
          },
        ],
        provenanceLinks: [
          {
            id: "prov-claude-1",
            source: "claude-code",
            sessionId: "cursor-session-1",
            rawEventId: "raw-claude-1",
            messageId: "msg-claude-1",
            metadata: {},
          },
        ],
      },
    });

    expect(storage.getMessageTrace("msg-claude-1")).toMatchObject({
      messageId: "msg-claude-1",
      rawEventId: "raw-claude-1",
      provenanceId: "prov-claude-1",
    });
  });

  it("stores oversized payload content behind a RawPayloadPointer", async () => {
    const storage = createStorage({ appDir: await createTempAppDir(), inlinePayloadByteLimit: 64 });
    const largeContent = "x".repeat(512);

    const result = await storage.storeRawEvent(
      rawEvent({
        id: "raw-large-1",
        eventId: "evt-large-1",
        payload: { actor: "tool", content: largeContent },
      }),
    );

    const pointer = storage.getRawPayloadPointer("raw-large-1");
    const blobContents = await readFile(pointer?.path ?? "", "utf8");

    expect(pointer).toMatchObject({
      rawEventId: "raw-large-1",
      byteSize: expect.any(Number),
      sha256: result.hash,
      status: "stored",
    });
    expect(pointer?.path).not.toBe(result.payloadPath);
    expect(pointer?.path).toContain("raw-payloads/sha256/");
    expect(blobContents).toContain(largeContent);
    expect(pointer?.byteSize).toBeGreaterThan(64);
  });
});
