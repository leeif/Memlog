import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  SettingsSchema,
  loadSettings,
  migrateSettings,
} from "../src/settings.js";

describe("SettingsSchema (Task 15)", () => {
  it("AC-15.1: schema shape has no top-level 'model' field", () => {
    const shape = (SettingsSchema as unknown as { shape: Record<string, unknown> })
      .shape;
    expect(Object.keys(shape)).not.toContain("model");
    expect(Object.keys(shape)).toContain("llm");
    expect(Object.keys(shape)).toContain("embedding");
  });

  it("AC-15.1: schema accepts the new structured payload", () => {
    const ok = SettingsSchema.safeParse({
      llm: { provider: "openai", model: "gpt-4o-mini" },
      embedding: { enable: false, provider: "local" },
    });
    expect(ok.success).toBe(true);
    if (ok.success) {
      expect(ok.data.llm).toEqual({ provider: "openai", model: "gpt-4o-mini" });
      expect(ok.data.embedding).toEqual({ enable: false, provider: "local" });
    }
  });

  it("AC-15.1: llm requires provider and model", () => {
    const bad = SettingsSchema.safeParse({ llm: { provider: "openai" } });
    expect(bad.success).toBe(false);
  });

  it("AC-15.1: embedding.baseUrl optional, model optional, enable required-ish via migration", () => {
    const ok = SettingsSchema.safeParse({
      llm: { provider: "openai", model: "gpt-4o-mini", baseUrl: "https://x" },
      embedding: { enable: true, provider: "openai", model: "text-embed-3", baseUrl: "https://x" },
    });
    expect(ok.success).toBe(true);
  });
});

describe("loadSettings + migration (Task 15)", () => {
  let appDir: string;
  beforeEach(() => {
    appDir = mkdtempSync(join(tmpdir(), "memlog-settings-mig-"));
  });
  afterEach(() => {
    rmSync(appDir, { recursive: true, force: true });
  });

  it("AC-15.2: legacy {model:'openai/gpt-4o-mini'} → structured shape after loadSettings", async () => {
    writeFileSync(
      join(appDir, "settings.json"),
      JSON.stringify({ model: "openai/gpt-4o-mini" }),
    );
    const loaded = await loadSettings(appDir);
    expect(loaded.llm).toEqual({ provider: "openai", model: "gpt-4o-mini" });
    expect(loaded.embedding).toEqual({ enable: false, provider: "local" });
    expect((loaded as Record<string, unknown>).model).toBeUndefined();
  });

  it("AC-15.2: migrateSettings stands alone on raw legacy input", () => {
    const r = migrateSettings({ model: "anthropic/claude-3-5" });
    expect(r.migrated).toBe(true);
    expect(r.settings.llm).toEqual({ provider: "anthropic", model: "claude-3-5" });
    expect((r.settings as Record<string, unknown>).model).toBeUndefined();
  });

  it("AC-15.2: returns {} for missing settings file", async () => {
    const loaded = await loadSettings(appDir);
    expect(loaded).toEqual({});
  });
});

describe("AC-15.3: no source file uses settings.model (flat)", () => {
  it("source tree has no `settings.model` accesses", () => {
    const root = join(__dirname, "..", "..", "..");
    const packagesDir = join(root, "packages");
    const offenders: string[] = [];

    function walk(dir: string): void {
      for (const entry of readdirSync(dir)) {
        const full = join(dir, entry);
        const st = statSync(full);
        if (st.isDirectory()) {
          if (entry === "node_modules" || entry === "dist" || entry === "test")
            continue;
          walk(full);
          continue;
        }
        if (!entry.endsWith(".ts")) continue;
        const text = readFileSync(full, "utf8");
        // Look for `settings.model` not followed by `.` (which would be .modelXXX).
        // Allow `settings.model` ONLY inside settings.ts (migration code).
        if (full.endsWith("/packages/core/src/settings.ts")) continue;
        const re = /\bsettings\.model\b(?!\w)/g;
        if (re.test(text)) offenders.push(relative(root, full));
      }
    }
    walk(packagesDir);
    expect(offenders).toEqual([]);
  });
});
