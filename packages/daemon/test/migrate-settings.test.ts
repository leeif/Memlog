import { describe, expect, it } from "vitest";

import { migrateSettings } from "../src/config/migrate-settings.js";

describe("migrateSettings (daemon re-export)", () => {
  it("AC-1.3 / AC-15.2: legacy flat 'model' → structured llm", () => {
    const r = migrateSettings({ model: "openai/gpt-4o-mini" });
    expect(r.migrated).toBe(true);
    expect(r.settings.llm).toEqual({ provider: "openai", model: "gpt-4o-mini" });
    expect((r.settings as Record<string, unknown>).model).toBeUndefined();
    expect(r.settings.embedding).toEqual({ enable: false, provider: "local" });
  });

  it("idempotent on already-structured settings (only adds embedding default once)", () => {
    const r1 = migrateSettings({ llm: { provider: "openai", model: "gpt-4o-mini" } });
    expect(r1.migrated).toBe(true);
    const r2 = migrateSettings(r1.settings);
    expect(r2.migrated).toBe(false);
    expect(r2.settings).toEqual(r1.settings);
  });

  it("preserves unrelated keys", () => {
    const r = migrateSettings({
      model: "anthropic/claude-3-5",
      logLevel: "info",
    });
    expect(r.settings.logLevel).toBe("info");
    expect(r.settings.llm).toEqual({ provider: "anthropic", model: "claude-3-5" });
  });
});
