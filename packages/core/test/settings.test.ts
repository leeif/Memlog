import { mkdtempSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  DEFAULT_MEMORY_CONFIG,
  loadMemoryConfig,
  loadSettings,
  saveMemoryConfig,
  saveSettings,
  updateMemoryConfig,
  updateSettings,
  parseModelString,
} from "../src/settings.js";

describe("settings module", () => {
  let appDir: string;

  beforeEach(() => {
    appDir = mkdtempSync(join(tmpdir(), "mfh-settings-"));
  });

  afterEach(() => {
    rmSync(appDir, { recursive: true, force: true });
  });

  describe("loadSettings", () => {
    it("returns {} when settings.json does not exist (AC-M1.1)", async () => {
      const result = await loadSettings(appDir);
      expect(result).toEqual({});
    });

    it("returns parsed JSON when the file exists and validates (AC-M1.2)", async () => {
      writeFileSync(
        join(appDir, "settings.json"),
        JSON.stringify({ model: "github-copilot/gpt-5" }),
      );
      const result = await loadSettings(appDir);
      expect(result).toEqual({ model: "github-copilot/gpt-5" });
    });

    it("preserves unknown forward-compatible fields (AC-M1.3)", async () => {
      writeFileSync(
        join(appDir, "settings.json"),
        JSON.stringify({ model: "openai/gpt-4o-mini", futureFlag: true }),
      );
      const result = await loadSettings(appDir);
      expect(result).toMatchObject({
        model: "openai/gpt-4o-mini",
        futureFlag: true,
      });
    });

    it("parses logLevel when present", async () => {
      writeFileSync(
        join(appDir, "settings.json"),
        JSON.stringify({ logLevel: "warn" }),
      );
      const result = await loadSettings(appDir);
      expect(result.logLevel).toBe("warn");
    });

    it("rejects an invalid logLevel value", async () => {
      writeFileSync(
        join(appDir, "settings.json"),
        JSON.stringify({ logLevel: "loud" }),
      );
      await expect(loadSettings(appDir)).rejects.toThrow(/logLevel/);
    });
  });

  describe("memory config", () => {
    it("returns defaults when config.json does not exist", async () => {
      const result = await loadMemoryConfig(appDir);

      expect(result).toEqual(DEFAULT_MEMORY_CONFIG);
      expect(existsSync(join(appDir, "config.json"))).toBe(false);
    });

    it("writes config.json without creating settings.json", async () => {
      await saveMemoryConfig(appDir, {
        ...DEFAULT_MEMORY_CONFIG,
        dreaming: {
          ...DEFAULT_MEMORY_CONFIG.dreaming,
          schedule: "weekly",
        },
      });

      const loaded = await loadMemoryConfig(appDir);
      expect(loaded.dreaming.schedule).toBe("weekly");
      expect(existsSync(join(appDir, "config.json"))).toBe(true);
      expect(existsSync(join(appDir, "settings.json"))).toBe(false);
    });

    it("merges memory config patches and validates schedule values", async () => {
      const updated = await updateMemoryConfig(appDir, {
        dreaming: {
          ...DEFAULT_MEMORY_CONFIG.dreaming,
          schedule: "off",
        },
      });

      expect(updated.raw.shard_max_lines).toBe(DEFAULT_MEMORY_CONFIG.raw.shard_max_lines);
      expect(updated.dreaming.schedule).toBe("off");

      writeFileSync(join(appDir, "config.json"), JSON.stringify({ dreaming: { schedule: "0 3 * * *" } }));
      await expect(loadMemoryConfig(appDir)).rejects.toThrow(/schedule/);
    });
  });

  describe("saveSettings", () => {
    it("writes JSON that round-trips through loadSettings (AC-M1.4)", async () => {
      await saveSettings(appDir, { model: "github-copilot/gpt-5" });
      const loaded = await loadSettings(appDir);
      expect(loaded).toEqual({ model: "github-copilot/gpt-5" });
      expect(existsSync(join(appDir, "settings.json"))).toBe(true);
    });
  });

  describe("updateSettings", () => {
    it("merges into existing without losing unknown fields (AC-M1.5)", async () => {
      writeFileSync(
        join(appDir, "settings.json"),
        JSON.stringify({ model: "openai/gpt-4o-mini", futureFlag: true }),
      );
      await updateSettings(appDir, { model: "github-copilot/claude-sonnet-4" });
      const loaded = await loadSettings(appDir);
      expect(loaded).toMatchObject({
        model: "github-copilot/claude-sonnet-4",
        futureFlag: true,
      });
    });
  });

  describe("parseModelString", () => {
    it("splits provider and modelId (AC-M1.6)", () => {
      expect(parseModelString("github-copilot/claude-sonnet-4")).toEqual({
        providerId: "github-copilot",
        modelId: "claude-sonnet-4",
      });
    });

    it("splits on the first slash only (AC-M1.7)", () => {
      expect(parseModelString("openai/gpt-4o-mini-2024-07-18")).toEqual({
        providerId: "openai",
        modelId: "gpt-4o-mini-2024-07-18",
      });
    });

    it("throws Error mentioning 'model' on missing slash (AC-M1.8)", () => {
      expect(() => parseModelString("invalid")).toThrow(/model/);
    });

    it("throws on empty provider or model side (AC-M1.9)", () => {
      expect(() => parseModelString("/foo")).toThrow();
      expect(() => parseModelString("foo/")).toThrow();
    });
  });
});
