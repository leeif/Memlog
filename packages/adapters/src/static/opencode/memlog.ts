// memlog managed plugin — do not edit by hand. Regenerate via `memlog hooks install`.
// This plugin forwards selected OpenCode session events to the local memlog daemon.

type ShellCommand = { quiet(): Promise<void> };
type Shell = (strings: TemplateStringsArray, ...values: unknown[]) => ShellCommand;
type OpenCodeEvent = { type: string; properties?: Record<string, unknown> } & Record<string, unknown>;
type SessionMessagesClient = { session: { messages(args: { path: { id: string } }): Promise<{ data: unknown[] }> } };
type Plugin = (context: { $: Shell; client: SessionMessagesClient }) => Promise<{ event(args: { event: OpenCodeEvent }): Promise<void> }>;

const FORWARDED = new Set(["session.idle"]);

const memlog: Plugin = async ({ $, client }) => {
  const ingest = async (eventType: string, sessionID: string, messages: unknown[]) => {
    if (messages.length === 0) return;
    const payload = JSON.stringify({ event: eventType, input: { sessionID, messages } });
    try {
      await $`echo ${payload} | {{RUNNER}} ingest --source opencode --event-json -`.quiet();
      // console.error(`[memlog] ingested event=${eventType}`);
    } catch (err) {
      // fail-open: ingestion failures must never block the agent loop.
      // console.error(`[memlog] ingest failed event=${eventType} err=${(err as Error)?.message ?? err}`);
    }
  };

  return {
    event: async ({ event }) => {
      if (!FORWARDED.has(event.type)) return;

      const sessionID = typeof event.properties?.sessionID === "string" ? event.properties.sessionID : undefined;
      if (!sessionID) return;

      const messages = await client.session.messages({ path: { id: sessionID } });
      if (messages.data.length > 0) {
        await ingest(event.type, sessionID, messages.data);
      }
    },
  };
};

export default memlog;
