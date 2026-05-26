import { TagsListResponseSchema } from "@memoryforhuman/daemon";
import type { CliIO } from "./ingest.js";

export async function tagsCommand(rest: string[], io: CliIO): Promise<number> {
  let status = "active";
  let limit = 50;
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (a === "--status") status = rest[++i];
    else if (a === "--limit") limit = Number(rest[++i]);
  }
  const url = `${io.daemonUrl ?? "http://127.0.0.1:39397"}/v2/tags?status=${encodeURIComponent(status)}&limit=${limit}`;
  const f = io.fetch ?? fetch;
  const res = await f(url);
  if (!res.ok) {
    io.stderr.write(`HTTP ${res.status}: ${await res.text()}\n`);
    return 1;
  }
  const data = TagsListResponseSchema.parse(await res.json());
  io.stdout.write("name\tstatus\tfragment_count\tlast_seen\n");
  for (const t of data.tags) {
    io.stdout.write(`${t.name}\t${t.status}\t${t.fragment_count}\t${t.last_seen_at ?? ""}\n`);
  }
  return 0;
}
