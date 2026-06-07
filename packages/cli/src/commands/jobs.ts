import {
  JobDetailSchema,
  JobsInflightResponseSchema,
  JobsRunResponseSchema,
  type JobDetail,
  type JobSummary,
} from "@memlog/daemon";
import type { CliIO } from "./ingest.js";

const DEFAULT_DAEMON_URL = "http://127.0.0.1:39397";

function daemonUrl(io: CliIO): string {
  return io.daemonUrl ?? DEFAULT_DAEMON_URL;
}

interface ListArgs {
  limit: number;
  json: boolean;
}

function parseListArgs(rest: string[]): ListArgs {
  const out: ListArgs = { limit: 50, json: false };
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (a === "--json") out.json = true;
    else if (a === "--limit") {
      const v = rest[++i];
      const n = v === undefined ? NaN : Number(v);
      if (Number.isFinite(n) && Number.isInteger(n) && n > 0) out.limit = n;
    }
  }
  return out;
}

interface ShowArgs {
  id: string;
  json: boolean;
}

function parseShowArgs(rest: string[]): ShowArgs | null {
  let id: string | undefined;
  let json = false;
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i]!;
    if (a === "--json") json = true;
    else if (!id) id = a;
  }
  if (!id) return null;
  return { id, json };
}

function formatJobRow(j: JobSummary): string {
  return [
    String(j.id),
    j.type,
    j.status,
    String(j.attempts),
    j.scheduled_at,
    j.last_error ?? "",
  ].join("\t");
}

function formatJobDetail(d: JobDetail): string {
  const lines = [
    `id: ${d.id}`,
    `type: ${d.type}`,
    `status: ${d.status}`,
    `attempts: ${d.attempts}`,
    `scheduled_at: ${d.scheduled_at}`,
    `updated_at: ${d.updated_at}`,
    `last_error: ${d.last_error ?? ""}`,
    `payload: ${JSON.stringify(d.payload)}`,
    `created_at: ${d.created_at}`,
  ];
  return lines.join("\n") + "\n";
}

async function listJobs(rest: string[], io: CliIO): Promise<number> {
  const args = parseListArgs(rest);
  const url = `${daemonUrl(io)}/v2/jobs/inflight?limit=${args.limit}`;
  const f = io.fetch ?? fetch;
  let res: Response;
  try {
    res = await f(url);
  } catch {
    io.stderr.write(`error: cannot reach daemon at ${daemonUrl(io)}\n`);
    return 1;
  }
  if (!res.ok) {
    io.stderr.write(`HTTP ${res.status}: ${await res.text()}\n`);
    return 1;
  }
  const data = JobsInflightResponseSchema.parse(await res.json());
  if (args.json) {
    io.stdout.write(`${JSON.stringify(data)}\n`);
    return 0;
  }
  io.stdout.write(`id\ttype\tstatus\tattempts\tscheduled_at\tlast_error?\n`);
  for (const j of data.jobs) {
    io.stdout.write(`${formatJobRow(j)}\n`);
  }
  return 0;
}

async function showJob(rest: string[], io: CliIO): Promise<number> {
  const args = parseShowArgs(rest);
  if (!args) {
    io.stderr.write("memlog jobs show <id> [--json]\n");
    return 2;
  }
  const url = `${daemonUrl(io)}/v2/jobs/${encodeURIComponent(args.id)}`;
  const f = io.fetch ?? fetch;
  let res: Response;
  try {
    res = await f(url);
  } catch {
    io.stderr.write(`error: cannot reach daemon at ${daemonUrl(io)}\n`);
    return 1;
  }
  if (res.status === 404) {
    io.stderr.write(`job not found: ${args.id}\n`);
    return 1;
  }
  if (!res.ok) {
    io.stderr.write(`HTTP ${res.status}: ${await res.text()}\n`);
    return 1;
  }
  const data = JobDetailSchema.parse(await res.json());
  if (args.json) {
    io.stdout.write(`${JSON.stringify(data)}\n`);
    return 0;
  }
  io.stdout.write(formatJobDetail(data));
  return 0;
}

async function runJob(type: string, io: CliIO): Promise<number> {
  const url = `${daemonUrl(io)}/v2/jobs/${encodeURIComponent(type)}/run`;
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

export async function jobsCommand(rest: string[], io: CliIO): Promise<number> {
  const [sub, ...subRest] = rest;
  if (sub === "list") return listJobs(subRest, io);
  if (sub === "show") return showJob(subRest, io);
  if (sub === "run") {
    const type = subRest[0];
    if (!type) {
      io.stderr.write("memo jobs run <type>\n");
      return 2;
    }
    return runJob(type, io);
  }
  io.stderr.write("memlog jobs <list|show|run> [...]\n");
  return 2;
}
