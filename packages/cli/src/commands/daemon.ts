import { createStorage } from "../../../storage/src/index.js";
import { startDaemonServer } from "../../../daemon/src/server.js";

export async function startDaemonCommand(appDir: string): Promise<void> {
  await startDaemonServer({ storage: createStorage({ appDir }) });
}
