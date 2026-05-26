import { RetrieveResponseSchema, type RetrieveRequest } from "@memoryforhuman/daemon";
import type { CliIO } from "./ingest.js";

export async function recallCommand(rest: string[], io: CliIO): Promise<number> {
  let k: number | undefined;
  let debug = false;
  const positional: string[] = [];
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (a === "-k" || a === "--k") k = Number(rest[++i]);
    else if (a === "--debug") debug = true;
    else positional.push(a);
  }
  const query = positional.join(" ");
  if (!query) {
    io.stderr.write("memo recall: query is required\n");
    return 2;
  }
  const body: RetrieveRequest = { query, ...(k !== undefined ? { k } : {}), withDebug: debug };
  const f = io.fetch ?? fetch;
  const url = (io.daemonUrl ?? "http://127.0.0.1:39397") + "/v2/retrieve";
  const res = await f(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    io.stderr.write(`HTTP ${res.status}: ${await res.text()}\n`);
    return 1;
  }
  const data = RetrieveResponseSchema.parse(await res.json());
  for (const fr of data.fragments) {
    io.stdout.write(`${fr.score.toFixed(3)}\t${fr.id}\t${fr.content}\n`);
  }
  if (debug && data.debug) {
    io.stdout.write(`reasoning: ${data.debug.reasoning}\n`);
    io.stdout.write(`expandedTags: ${data.debug.expandedTags.join(",")}\n`);
  }
  return 0;
}
