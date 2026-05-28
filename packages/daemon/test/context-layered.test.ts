import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { SCHEMA_VERSION } from "@memlog/storage";
import {
  buildConfigLayer,
  buildProvidersLayer,
  buildReposLayer,
  buildServicesLayer,
  buildHandlersLayer,
  buildDaemonContext,
} from "../src/context/index.js";

describe("layered buildDaemonContext", () => {
  it("each layer is independently importable and callable", async () => {
    const appDir = mkdtempSync(join(tmpdir(), "memlog-ctx-layer-"));
    try {
      const config = buildConfigLayer({ appDir });
      expect(config.appDir).toBe(appDir);

      const providers = await buildProvidersLayer(config);
      expect(providers.handle.db).toBeDefined();

      const repos = buildReposLayer(providers);
      expect(repos.jobRepo).toBeDefined();
      expect(repos.tagRepo).toBeDefined();
      expect(repos.tagEdgeRepo).toBeDefined();

      const services = buildServicesLayer(repos, providers);
      expect(services.state.schedulerRunning).toBe(true);
      expect(services.state.workerRunning).toBe(true);

      const context = buildHandlersLayer(providers, repos, services);
      expect(context.lifecycle().scheduler).toBe("running");

      await Promise.all([services.scheduler.stop(), services.worker.stop()]);
      providers.handle.close();
    } finally {
      rmSync(appDir, { recursive: true, force: true });
    }
  });

  it("lifecycle.dbVersion reflects the real schema version, not a literal", async () => {
    const appDir = mkdtempSync(join(tmpdir(), "memlog-ctx-dbver-"));
    try {
      const handles = await buildDaemonContext({ appDir });
      const status = handles.context.lifecycle();
      expect(status.dbVersion).toBe(SCHEMA_VERSION);
      await handles.shutdown();
    } finally {
      rmSync(appDir, { recursive: true, force: true });
    }
  });
});
