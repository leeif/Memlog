#!/usr/bin/env node
import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import process from "node:process";

import {
  runHooksInstallCommand,
  runIngestCommand,
  runDreamCommand,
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
  dream                              Run memory dreaming now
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
`;

function resolveAppDir(argv: string[]): string {
  const index = argv.indexOf("--app-dir");
  if (index >= 0 && argv[index + 1]) {
    return argv[index + 1]!;
  }
  return process.env.MEMORYFORHUMAN_APP_DIR ?? join(homedir(), ".memoryforhuman");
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

async function main(rawArgv: string[]): Promise<number> {
  if (rawArgv.length === 0 || rawArgv[0] === "-h" || rawArgv[0] === "--help") {
    process.stdout.write(HELP_TEXT);
    return 0;
  }
  if (rawArgv[0] === "-v" || rawArgv[0] === "--version") {
    process.stdout.write("memoryforhuman 0.0.0\n");
    return 0;
  }

  const appDir = resolveAppDir(rawArgv);
  mkdirSync(appDir, { recursive: true });
  const argv = stripGlobalFlags(rawArgv);
  const [command, ...rest] = argv;

  switch (command) {
    case "daemon": {
      const subcommand = rest[0];
      if (!subcommand || subcommand === "-h" || subcommand === "--help") {
        process.stdout.write(DAEMON_HELP_TEXT);
        return 0;
      }

      switch (subcommand) {
        case "start": {
          const result = await startDaemon(appDir);
          if (result.ok) {
            process.stdout.write(`started pid=${result.pid}\n`);
            return 0;
          } else {
            if (result.error === "already_running") {
              process.stderr.write(`Error: daemon already running\n`);
            } else {
              process.stderr.write(`Error: failed to start daemon\n`);
            }
            return 1;
          }
        }

        case "stop": {
          const result = await stopDaemon(appDir);
          if (result.ok) {
            process.stdout.write(`stopped\n`);
            return 0;
          } else {
            process.stderr.write(`Error: daemon not running\n`);
            return 1;
          }
        }

        case "status": {
          const result = await daemonStatus(appDir);
          if (result.running) {
            process.stdout.write(`running pid=${result.pid} port=${result.port}\n`);
          } else {
            process.stdout.write(`stopped\n`);
          }
          return 0;
        }

        default: {
          process.stderr.write(`Unknown daemon subcommand: ${subcommand}\n\n${DAEMON_HELP_TEXT}`);
          return 2;
        }
      }
    }

    case "ingest": {
      const result = await runIngestCommand({
        appDir,
        argv: rest,
        stdin: process.stdin,
      });
      process.stdout.write(`${JSON.stringify(result)}\n`);
      return result.ok ? 0 : 1;
    }

    case "dream": {
      const result = await runDreamCommand({ appDir, argv: rest });
      process.stdout.write(`${JSON.stringify(result)}\n`);
      return result.ok ? 0 : 1;
    }

    case "models": {
      const result = await runModelsCommand({
        appDir,
        isTTY: process.stdout.isTTY ?? false,
      });
      return result.ok ? 0 : 1;
    }

    case "hooks": {
      const subcommand = rest[0];
      if (!subcommand || subcommand === "-h" || subcommand === "--help") {
        process.stdout.write(HOOKS_HELP_TEXT);
        return 0;
      }

      if (subcommand !== "install") {
        process.stderr.write(`Unknown hooks subcommand: ${subcommand}\n\n${HOOKS_HELP_TEXT}`);
        return 2;
      }

      const configDir = process.env.MEMORYFORHUMAN_CONFIG_DIR ?? homedir();
      const result = await runHooksInstallCommand({
        configDir,
        isTTY: process.stdout.isTTY ?? false,
        sources: rest[1] ? [rest[1] as never] : undefined,
      });
      return result.ok ? 0 : 1;
    }

    default: {
      process.stderr.write(`Unknown command: ${command}\n\n${HELP_TEXT}`);
      return 2;
    }
  }
}

main(process.argv.slice(2)).then(
  (code) => process.exit(code),
  (error) => {
    process.stderr.write(`${error instanceof Error ? error.stack ?? error.message : String(error)}\n`);
    process.exit(1);
  },
);
