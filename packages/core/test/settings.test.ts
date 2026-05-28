import { mkdtempSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  loadSettings,
  saveSettings,
  updateSettings,
  parseModelString,
} from "../src/settings.js";

describe("settings module", () => {
  let appDir: string;

  beforeEach(() => {
    appDir = mkdtempSync(join(tmpdir(), "memlog-settings-"));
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
        JSON.stringify({ llm: { provider: "github-copilot", model: "gpt-5" } }),
      );
      const result = await loadSettings(appDir);
      expect(result.llm).toEqual({ provider: "github-copilot", model: "gpt-5" });
    });

    it("preserves unknown forward-compatible fields (AC-M1.3)", async () => {
      writeFileSync(
        join(appDir, "settings.json"),
        JSON.stringify({
          llm: { provider: "openai", model: "gpt-4o-mini" },
          futureFlag: true,
        }),
      );
      const result = await loadSettings(appDir);
      expect(result).toMatchObject({
        llm: { provider: "openai", model: "gpt-4o-mini" },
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

  describe("saveSettings", () => {
    it("writes JSON that round-trips through loadSettings (AC-M1.4)", async () => {
      await saveSettings(appDir, {
        llm: { provider: "github-copilot", model: "gpt-5" },
      });
      const loaded = await loadSettings(appDir);
      expect(loaded.llm).toEqual({ provider: "github-copilot", model: "gpt-5" });
      expect(existsSync(join(appDir, "settings.json"))).toBe(true);
    });
  });

  describe("updateSettings", () => {
    it("merges into existing without losing unknown fields (AC-M1.5)", async () => {
      writeFileSync(
        join(appDir, "settings.json"),
        JSON.stringify({
          llm: { provider: "openai", model: "gpt-4o-mini" },
          futureFlag: true,
        }),
      );
      await updateSettings(appDir, {
        llm: { provider: "github-copilot", model: "claude-sonnet-4" },
      });
      const loaded = await loadSettings(appDir);
      expect(loaded).toMatchObject({
        llm: { provider: "github-copilot", model: "claude-sonnet-4" },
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
