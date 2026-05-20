import { mkdirSync } from "node:fs";
import process from "node:process";

import { createLogger, loadSettings, type Logger } from "../../../core/src/index.js";
import { startDaemonServer } from "../../../daemon/src/server.js";
import { createStorage } from "../../../storage/src/index.js";

const appDir = process.argv[2];

if (!appDir) {
  throw new Error("daemon-child requires an appDir argument");
}

mkdirSync(appDir, { recursive: true });

const settings = await loadSettings(appDir);
const logger: Logger = createLogger({ appDir, level: settings.logLevel });

function bindConsole(): void {
  console.debug = (...args: unknown[]) => logger.debug(...args);
  console.log = (...args: unknown[]) => logger.info(...args);
  console.info = (...args: unknown[]) => logger.info(...args);
  console.warn = (...args: unknown[]) => logger.warn(...args);
  console.error = (...args: unknown[]) => logger.error(...args);
}
bindConsole();

process.on("uncaughtException", (err) => {
  logger.error("uncaughtException", err);
});
process.on("unhandledRejection", (reason) => {
  logger.error("unhandledRejection", reason);
});

logger.info(`daemon-child starting (pid=${process.pid}, appDir=${appDir}, level=${logger.level})`);

const storage = createStorage({ appDir });
const server = await startDaemonServer({ appDir, storage, logger });
const keepAlive = setInterval(() => undefined, 1 << 30);

logger.info(`daemon listening`);

const shutdown = async (): Promise<void> => {
  logger.info("daemon shutting down");
  clearInterval(keepAlive);
  await server.close();
  await logger.close();
  process.exit(0);
};

process.once("SIGTERM", () => {
  void shutdown();
});

process.once("SIGINT", () => {
  void shutdown();
});
