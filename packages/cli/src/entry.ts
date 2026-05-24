#!/usr/bin/env node
import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { fileURLToPath } from "node:url";
import { join, resolve } from "node:path";
import process from "node:process";
import type { Readable } from "node:stream";

import {
  runHooksInstallCommand,
  runHooksListCommand,
  formatHooksList,
  runIngestCommand,
  runIngestFileCommand,
  runDreamCommand,
  runDreamMergeCommand,
  formatDaemonStateLine,
  formatDaemonStatusOutput,
  startDaemon,
  stopDaemon,
  daemonStatus,
  runModelsCommand,
} from "./index.js";

const HELP_TEXT = `memoryforhuman — local memory daemon CLI

Usage:
  memoryforhuman <command> [options]

Commands:
  daemon start|stop|status          Manage the local daemon HTTP server
  ingest --source <s> --event-json -  Ingest a JSON event from stdin
  dream [--dry-run]                 Run memory dreaming now (--dry-run reports what would be consumed)
  dream merge [--apply --yes]       Propose/apply tag merges (dry-run by default; see \`dream merge -h\`)
  models                            Configure AI provider credentials
  hooks install                     Install hook adapters for supported sources

Global options:
  --app-dir <path>   Override the app data directory (default: ~/.memoryforhuman)
  -h, --help         Show this help
  -v, --version      Show CLI version

Examples:
  memoryforhuman daemon start
  memoryforhuman daemon stop
  memoryforhuman daemon status
  echo '{"foo":1}' | memoryforhuman ingest --source claude-code --event-json -
  memoryforhuman hooks install
  memoryforhuman models
`;

const DAEMON_HELP_TEXT = `memoryforhuman daemon — manage the local daemon

Usage:
  memoryforhuman daemon <subcommand>

Subcommands:
  start                 Start the daemon
  stop                  Stop the daemon
  status                Check daemon status
`;

const HOOKS_HELP_TEXT = `memoryforhuman hooks — manage hook adapters

Usage:
  memoryforhuman hooks <subcommand>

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
}

function resolveAppDir(argv: string[], env: Record<string, string | undefined>): string {
  const index = argv.indexOf("--app-dir");
  if (index >= 0 && argv[index + 1]) {
    return argv[index + 1]!;
  }
  return env.MEMORYFORHUMAN_APP_DIR ?? join(homedir(), ".memoryforhuman");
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
  const stdin = options.stdin ?? process.stdin;
  const stdout = options.stdout ?? process.stdout;
  const stderr = options.stderr ?? process.stderr;

  if (rawArgv.length === 0 || rawArgv[0] === "-h" || rawArgv[0] === "--help") {
    stdout.write(HELP_TEXT);
    return 0;
  }
  if (rawArgv[0] === "-v" || rawArgv[0] === "--version") {
    stdout.write("memoryforhuman 0.0.0\n");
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

    case "ingest": {
      if (rest[0] === "file") {
        const fileResult = await runIngestFileCommand({
          appDir,
          argv: rest.slice(1),
          env,
        });
        if (fileResult.stdout) stdout.write(fileResult.stdout);
        if (fileResult.stderr) stderr.write(fileResult.stderr);
        return fileResult.exitCode;
      }
      const result = await runIngestCommand({
        appDir,
        argv: rest,
        stdin,
        env,
      });
      stdout.write(`${JSON.stringify(result)}\n`);
      return result.ok ? 0 : 1;
    }

    case "dream": {
      if (rest[0] === "merge") {
        const result = await runDreamMergeCommand({ appDir, argv: rest.slice(1), env });
        if (result.stdout) stdout.write(result.stdout);
        if (result.stderr) stderr.write(result.stderr);
        return result.exitCode;
      }
      const result = await runDreamCommand({ appDir, argv: rest, env });
      if (result.stdout) stdout.write(result.stdout);
      if (result.stderr) stderr.write(result.stderr);
      return result.exitCode;
    }

    case "models": {
      const result = await runModelsCommand({
        appDir,
        isTTY: stdout.isTTY ?? false,
      });
      return result.ok ? 0 : 1;
    }

    case "hooks": {
      const subcommand = rest[0];
      if (!subcommand || subcommand === "-h" || subcommand === "--help") {
        stdout.write(HOOKS_HELP_TEXT);
        return 0;
      }

      const configDir = env.MEMORYFORHUMAN_CONFIG_DIR ?? homedir();

      switch (subcommand) {
        case "install": {
          const result = await runHooksInstallCommand({
            configDir,
            isTTY: stdout.isTTY ?? false,
            sources: rest[1] ? [rest[1] as never] : undefined,
            cliBinPath: options.cliBinPath ? resolve(options.cliBinPath) : process.argv[1] ? resolve(process.argv[1]) : undefined,
          });
          return result.ok ? 0 : 1;
        }

        case "list": {
          const result = await runHooksListCommand({ configDir });
          stdout.write(formatHooksList(result));
          return 0;
        }

        default: {
          stderr.write(`Unknown hooks subcommand: ${subcommand}\n\n${HOOKS_HELP_TEXT}`);
          return 2;
        }
      }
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
