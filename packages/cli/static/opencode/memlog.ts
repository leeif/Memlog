// memlog managed plugin — do not edit by hand. Regenerate via `memlog hooks install`.
// This plugin forwards selected OpenCode session events to the local memlog daemon.

import { error } from "console";

type SpawnOptions = {
  stdin?: "pipe" | "ignore" | "inherit";
  stdout?: "pipe" | "ignore" | "inherit";
  stderr?: "pipe" | "ignore" | "inherit";
};
type SpawnedProc = {
  stdin: { write(chunk: string): unknown; end(): unknown };
  exited: Promise<number>;
};
type BunLike = { spawn(cmd: string[], opts?: SpawnOptions): SpawnedProc };

type OpenCodeEvent = { type: string; properties?: Record<string, unknown> } & Record<string, unknown>;
type SessionMessagesClient = {
  session: { messages(args: { path: { id: string } }): Promise<{ data: unknown[] }> };
};
type Plugin = (context: {
  client: SessionMessagesClient;
}) => Promise<{ event(args: { event: OpenCodeEvent }): Promise<void> }>;

const FORWARDED = new Set(["session.idle"]);

// fail-open ingest: never throws. Uses stdin to avoid argv size limits.
const ingest = async (eventType: string, sessionID: string, messages: unknown[]): Promise<void> => {
  if (messages.length === 0) return;
  const payload = JSON.stringify({ event: eventType, input: { sessionID, messages } });
  try {
    const bun = (globalThis as { Bun?: BunLike }).Bun;
    if (!bun) return; // no Bun runtime → silently skip
    const proc = bun.spawn(
      ["memlog", "ingest", "--source", "opencode", "--event-json", "-"],
      { stdin: "pipe", stdout: "ignore", stderr: "ignore" },
    );
    try {
      proc.stdin.write(payload);
    } finally {
      proc.stdin.end();
    }
    await proc.exited;
  } catch (e) {
    // swallow: ingestion failures must never block the agent loop.
    // error is logged by the caller.
    console.error(`memlog ingest failed: ${e instanceof Error ? e.stack ?? e.message : String(e)}`);
  }
};

const memlog: Plugin = async ({ client }) => {
  return {
    event: async ({ event }) => {
      try {
        if (!FORWARDED.has(event.type)) return;

        const sessionID =
          typeof event.properties?.sessionID === "string" ? event.properties.sessionID : undefined;
        if (!sessionID) return;

        const res = await client.session.messages({ path: { id: sessionID } });
        const messages = Array.isArray(res?.data) ? res.data : [];
        if (messages.length === 0) return;

        await ingest(event.type, sessionID, messages);
      } catch (e) {
        // swallow: ingestion failures must never block the agent loop.
        // error is logged by the caller.
        console.error(`memlog ingest failed: ${e instanceof Error ? e.stack ?? e.message : String(e)}`);
      }
    },
  };
};

export default memlog;
