import { mkdirSync } from "node:fs";
import process from "node:process";

import { startDaemonServer } from "../../../daemon/src/server.js";
import { createStorage } from "../../../storage/src/index.js";

const appDir = process.argv[2];

if (!appDir) {
  throw new Error("daemon-child requires an appDir argument");
}

mkdirSync(appDir, { recursive: true });

const storage = createStorage({ appDir });
const server = await startDaemonServer({ appDir, storage });
const keepAlive = setInterval(() => undefined, 1 << 30);

const shutdown = async (): Promise<void> => {
  clearInterval(keepAlive);
  await server.close();
  process.exit(0);
};

process.once("SIGTERM", () => {
  void shutdown();
});

process.once("SIGINT", () => {
  void shutdown();
});
