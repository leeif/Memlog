#!/usr/bin/env node
// Launcher for the memoryforhuman CLI.
// Modeled on openclaw.mjs: enforce Node version, then hand off to the bundled
// entry inside ./dist/entry.js.

import { homedir } from "node:os";
import { join } from "node:path";

const REQUIRED_MAJOR = 20;

const [major] = process.versions.node.split(".").map(Number);
if (Number.isFinite(major) && major < REQUIRED_MAJOR) {
  process.stderr.write(
    `memoryforhuman requires Node.js >= ${REQUIRED_MAJOR}. Current version: ${process.versions.node}\n`,
  );
  process.exit(1);
}

function resolveAppDir(argv) {
  const index = argv.indexOf("--app-dir");
  if (index >= 0 && argv[index + 1]) {
    return argv[index + 1];
  }

  return process.env.MEMORYFORHUMAN_APP_DIR ?? join(homedir(), ".memoryforhuman");
}

async function maybeRunDaemonSubcommand(argv) {
  if (argv[0] !== "daemon") {
    return false;
  }

  const subcommand = argv[1];
  if (!subcommand || !["start", "stop", "status"].includes(subcommand)) {
    return false;
  }

  const { daemonStatus, startDaemon, stopDaemon } = await import("./dist/daemon.js");
  const appDir = resolveAppDir(argv);

  if (subcommand === "start") {
    const result = await startDaemon(appDir);
    if (!result.ok) {
      process.stderr.write(`${result.error}\n`);
      process.exit(1);
    }

    process.stdout.write(`started pid=${result.pid}\n`);
    return true;
  }

  if (subcommand === "stop") {
    const result = await stopDaemon(appDir);
    if (!result.ok) {
      process.stderr.write(`${result.error}\n`);
      process.exit(1);
    }

    process.stdout.write("stopped\n");
    return true;
  }

  const result = await daemonStatus(appDir);
  if (!result.running) {
    process.stdout.write("stopped\n");
    return true;
  }

  process.stdout.write(`running pid=${result.pid} port=${result.port}\n`);
  return true;
}

try {
  const handled = await maybeRunDaemonSubcommand(process.argv.slice(2));
  if (!handled) {
    await import("./dist/entry.js");
  }
} catch (error) {
  process.stderr.write(`memoryforhuman failed to start: ${error instanceof Error ? error.stack ?? error.message : String(error)}\n`);
  process.exit(1);
}
