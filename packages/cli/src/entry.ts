#!/usr/bin/env node
import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { fileURLToPath } from "node:url";
import { join, resolve } from "node:path";
import process from "node:process";
import type { Readable } from "node:stream";

import {
  formatDaemonStateLine,
  formatDaemonStatusOutput,
  startDaemon,
  stopDaemon,
  daemonStatus,
} from "./commands/daemon.js";

const HELP_TEXT = `memlog — local memory daemon CLI

Usage:
  memlog <command> [options]

Commands:
  recall <query>             Semantic/keyword recall over stored memos
  tags <subcommand>          List, rename, or delete tags
  report <subcommand>        Generate summaries / reports
  jobs <subcommand>          Inspect background job queue
  ingest                     Ingest a single event (stdin JSON)
  llm                        Configure summary LLM + embedding providers
  daemon start|stop|status   Manage the local daemon HTTP server
  hooks install|list         Install agent hooks (opencode)

Global options:
  --app-dir <path>   Override the app data directory (default: ~/.memlog)
  -h, --help         Show this help
  -v, --version      Show CLI version
`;

const DAEMON_HELP_TEXT = `memlog daemon — manage the local daemon

Usage:
  memlog daemon <subcommand>

Subcommands:
  start                 Start the daemon
  stop                  Stop the daemon
  status                Check daemon status
`;

const HOOKS_HELP_TEXT = `memlog hooks — manage hook adapters

Usage:
  memlog hooks <subcommand>

Subcommands:
  install               Install hooks for supported sources
  list                  List supported adapters and hook status
`;

interface MainOptions {
  env?: Record<string, string | undefined>;
  stdin?: Readable;
  stdout?: { isTTY?: boolean; write: (chunk: string) => unknown };
  stderr?: { write: (chunk: string) => unknown };
  cliBinPath?: string;
  fetch?: typeof fetch;
  daemonUrl?: string;
}

function resolveAppDir(argv: string[], env: Record<string, string | undefined>): string {
  const index = argv.indexOf("--app-dir");
  if (index >= 0 && argv[index + 1]) {
    return argv[index + 1]!;
  }
  return env.MEMLOG_APP_DIR ?? join(homedir(), ".memlog");
}

function stripGlobalFlags(argv: string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--app-dir") {
      i += 1;
      continue;
    }
    out.push(argv[i]!);
  }
  return out;
}

export async function main(rawArgv: string[], options: MainOptions = {}): Promise<number> {
  const env = options.env ?? process.env;
  const stdout = options.stdout ?? process.stdout;
  const stderr = options.stderr ?? process.stderr;

  if (rawArgv.length === 0 || rawArgv[0] === "-h" || rawArgv[0] === "--help") {
    stdout.write(HELP_TEXT);
    return 0;
  }
  if (rawArgv[0] === "-v" || rawArgv[0] === "--version") {
    stdout.write("memlog 0.0.0\n");
    return 0;
  }

  const appDir = resolveAppDir(rawArgv, env);
  mkdirSync(appDir, { recursive: true });
  const argv = stripGlobalFlags(rawArgv);
  const [command, ...rest] = argv;

  switch (command) {
    case "daemon": {
      const subcommand = rest[0];
      if (!subcommand || subcommand === "-h" || subcommand === "--help") {
        stdout.write(DAEMON_HELP_TEXT);
        return 0;
      }

      switch (subcommand) {
        case "start": {
          const result = await startDaemon(appDir);
          if (result.ok) {
            stdout.write(`${formatDaemonStateLine("started", { pid: result.pid })}\n`);
            return 0;
          } else {
            if (result.error === "already_running") {
              stderr.write(`Error: daemon already running\n`);
            } else {
              stderr.write(`Error: failed to start daemon\n`);
            }
            return 1;
          }
        }

        case "stop": {
          const result = await stopDaemon(appDir);
          if (result.ok) {
            stdout.write(`${formatDaemonStateLine("stopped")}\n`);
            return 0;
          } else {
            stderr.write(`Error: daemon not running\n`);
            return 1;
          }
        }

        case "status": {
          const result = await daemonStatus(appDir);
          if (result.running) {
            stdout.write(formatDaemonStatusOutput({ pid: result.pid, uptimeMs: result.uptimeMs, recentLogs: result.recentLogs }));
          } else {
            stdout.write(`${formatDaemonStateLine("not running")}\n`);
          }
          return 0;
        }

        default: {
          stderr.write(`Unknown daemon subcommand: ${subcommand}\n\n${DAEMON_HELP_TEXT}`);
          return 2;
        }
      }
    }

    case "llm": {
      const { runModelsCommand } = await import("./commands/llm.js");
      const stdinLike = (options.stdin ?? process.stdin) as { isTTY?: boolean };
      const isTTY = Boolean(stdinLike.isTTY) && Boolean(stdout.isTTY);
      const result = await runModelsCommand({ appDir, isTTY });
      return result.ok ? 0 : 1;
    }

    case "hooks": {
      const { runHooksInstallCommand, runHooksListCommand, formatHooksList } = await import(
        "./commands/hooks.js"
      );
      const subcommand = rest[0];
      if (!subcommand || subcommand === "-h" || subcommand === "--help") {
        stdout.write(HOOKS_HELP_TEXT);
        return 0;
      }

      const configDir = homedir();
      if (subcommand === "list") {
        const list = await runHooksListCommand({ configDir });
        stdout.write(formatHooksList(list));
        return 0;
      }
      if (subcommand === "install") {
        const stdinLike2 = (options.stdin ?? process.stdin) as { isTTY?: boolean };
        const isTTY = Boolean(stdinLike2.isTTY) && Boolean(stdout.isTTY);
        const result = await runHooksInstallCommand({
          configDir,
          isTTY,
          ...(options.cliBinPath ? { cliBinPath: options.cliBinPath } : {}),
        });
        return result.ok ? 0 : 1;
      }
      stderr.write(`Unknown hooks subcommand: ${subcommand}\n\n${HOOKS_HELP_TEXT}`);
      return 2;
    }

    case "recall":
    case "tags":
    case "report":
    case "jobs": {
      const io = {
        stdin: options.stdin ?? process.stdin,
        stdout,
        stderr,
        ...(options.fetch ? { fetch: options.fetch } : {}),
        ...(options.daemonUrl ? { daemonUrl: options.daemonUrl } : env.MEMO_DAEMON_URL ? { daemonUrl: env.MEMO_DAEMON_URL } : {}),
      };
      if (command === "recall") {
        const { recallCommand } = await import("./commands/recall.js");
        return await recallCommand(rest, io);
      }
      if (command === "tags") {
        const { tagsCommand } = await import("./commands/tags.js");
        return await tagsCommand(rest, io);
      }
      if (command === "report") {
        const { reportCommand } = await import("./commands/report.js");
        return await reportCommand(rest, io);
      }
      const { jobsCommand } = await import("./commands/jobs.js");
      return await jobsCommand(rest, io);
    }

    case "ingest": {
      const io = {
        stdin: options.stdin ?? process.stdin,
        stdout,
        stderr,
        ...(options.fetch ? { fetch: options.fetch } : {}),
        ...(options.daemonUrl ? { daemonUrl: options.daemonUrl } : env.MEMO_DAEMON_URL ? { daemonUrl: env.MEMO_DAEMON_URL } : {}),
      };
      const { ingestCommand } = await import("./commands/ingest.js");
      return await ingestCommand(rest, io);
    }

    default: {
      stderr.write(`Unknown command: ${command}\n\n${HELP_TEXT}`);
      return 2;
    }
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (error) => {
      process.stderr.write(`${error instanceof Error ? error.stack ?? error.message : String(error)}\n`);
      process.exit(1);
    },
  );
}
