#!/usr/bin/env node
import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import process from "node:process";

import {
  runHooksInstallCommand,
  runIngestCommand,
  runModelsTestCommand,
  startDaemonCommand,
} from "./index.js";

const HELP_TEXT = `memoryforhuman — local memory daemon CLI

Usage:
  memoryforhuman <command> [options]

Commands:
  daemon                            Start the local daemon HTTP server
  ingest --source <s> --event-json -  Ingest a JSON event from stdin
  models test                       Test the configured summarizer model
  hooks install [source|all]        Install hook adapters for supported sources

Global options:
  --app-dir <path>   Override the app data directory (default: ~/.memoryforhuman)
  -h, --help         Show this help
  -v, --version      Show CLI version

Examples:
  memoryforhuman daemon
  echo '{"foo":1}' | memoryforhuman ingest --source claude-code --event-json -
  memoryforhuman hooks install all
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
      await startDaemonCommand(appDir);
      process.stdout.write(`memoryforhuman daemon listening (app-dir=${appDir})\n`);
      await new Promise<void>((resolve) => {
        const stop = () => resolve();
        process.once("SIGINT", stop);
        process.once("SIGTERM", stop);
      });
      return 0;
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

    case "models": {
      if (rest[0] !== "test") {
        process.stderr.write(`Unknown models subcommand: ${rest[0] ?? "(none)"}\n`);
        return 2;
      }
      const result = await runModelsTestCommand({ appDir, env: process.env });
      process.stdout.write(`${JSON.stringify(result)}\n`);
      return result.status === "ok" ? 0 : 1;
    }

    case "hooks": {
      if (rest[0] !== "install") {
        process.stderr.write(`Unknown hooks subcommand: ${rest[0] ?? "(none)"}\n`);
        return 2;
      }
      const configDir = process.env.MEMORYFORHUMAN_CONFIG_DIR ?? homedir();
      const result = await runHooksInstallCommand({
        configDir,
        isTTY: Boolean(process.stdin.isTTY),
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
