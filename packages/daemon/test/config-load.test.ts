import { mkdtemp, readFile, rm, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  DEFAULT_DAEMON_PROVIDER_CONFIG,
  loadDaemonProviderConfig,
  loadDaemonProviderConfigDetailed,
} from "../src/config/load.js";

let appDir: string;

beforeEach(async () => {
  appDir = await mkdtemp(join(tmpdir(), "memlog-daemon-cfg-"));
});

afterEach(async () => {
  await rm(appDir, { recursive: true, force: true });
});

describe("loadDaemonProviderConfig", () => {
  it("AC-1.1: returns default stub config when settings.json is absent", async () => {
    const result = await loadDaemonProviderConfigDetailed(appDir);
    expect(result.usedDefaults).toBe(true);
    expect(result.migrated).toBe(false);
    expect(result.config).toEqual(DEFAULT_DAEMON_PROVIDER_CONFIG);
  });

  it("AC-1.2: reads nested llm and embedding from settings.json", async () => {
    await mkdir(appDir, { recursive: true });
    await writeFile(
      join(appDir, "settings.json"),
      JSON.stringify({
        llm: { provider: "openai", model: "gpt-4o-mini" },
        embedding: { enable: true, provider: "local" },
      }),
      "utf8",
    );
    const cfg = await loadDaemonProviderConfig(appDir);
    expect(cfg.llm).toEqual({ provider: "openai", model: "gpt-4o-mini" });
    expect(cfg.embedding).toEqual({ enable: true, provider: "local" });
  });

  it("AC-1.3: migrates legacy 'model' string and writes back in place", async () => {
    await mkdir(appDir, { recursive: true });
    await writeFile(
      join(appDir, "settings.json"),
      JSON.stringify({ model: "openai/gpt-4o-mini", other: 1 }),
      "utf8",
    );
    const detailed = await loadDaemonProviderConfigDetailed(appDir);
    expect(detailed.migrated).toBe(true);
    expect(detailed.config.llm).toEqual({ provider: "openai", model: "gpt-4o-mini" });
    expect(detailed.config.embedding).toEqual({ enable: false, provider: "local" });

    const raw = await readFile(join(appDir, "settings.json"), "utf8");
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    expect(parsed.model).toBeUndefined();
    expect(parsed.llm).toEqual({ provider: "openai", model: "gpt-4o-mini" });
    expect(parsed.embedding).toEqual({ enable: false, provider: "local" });
    expect(parsed.other).toBe(1);
  });
});
