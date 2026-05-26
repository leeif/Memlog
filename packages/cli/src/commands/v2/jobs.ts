import { JobsRunResponseSchema } from "@memoryforhuman/daemon";
import type { CliIO } from "./ingest.js";

export async function jobsCommand(rest: string[], io: CliIO): Promise<number> {
  const [sub, type] = rest;
  if (sub !== "run" || !type) {
    io.stderr.write("memo jobs run <type>\n");
    return 2;
  }
  const url = `${io.daemonUrl ?? "http://127.0.0.1:39397"}/v2/jobs/${encodeURIComponent(type)}/run`;
  const f = io.fetch ?? fetch;
  const res = await f(url, { method: "POST" });
  if (!res.ok) {
    io.stderr.write(`HTTP ${res.status}: ${await res.text()}\n`);
    return 1;
  }
  const data = JobsRunResponseSchema.parse(await res.json());
  io.stdout.write(`jobId: ${data.jobId}\n`);
  return 0;
}
