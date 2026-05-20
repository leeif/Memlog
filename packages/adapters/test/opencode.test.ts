import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { getAdapter, installHooks } from "../src/index.js";
import { __testing } from "../src/sources/opencode.js";

async function createTempHome(): Promise<string> {
  return mkdtemp(join(tmpdir(), "memoryforhuman-opencode-"));
}

function paths(home: string): { opencodeJson: string; pluginFile: string } {
  return {
    opencodeJson: join(home, ".config", "opencode", "opencode.json"),
    pluginFile: join(home, ".config", "opencode", "plugins", "memoryforhuman.ts"),
  };
}

describe("opencode hook adapter", () => {
  it("writes a managed plugin file and registers it in opencode.json", async () => {
    const home = await createTempHome();
    const { opencodeJson, pluginFile } = paths(home);

    const [result] = await installHooks({ configDir: home, sources: ["opencode"] });

    expect(result?.changed).toBe(true);
    expect(result?.configPath).toBe(opencodeJson);

    const pluginContents = await readFile(pluginFile, "utf8");
    expect(pluginContents).toContain("memoryforhuman managed plugin");
    expect(pluginContents).toContain("memoryforhuman ingest --source opencode --event-json -");
    expect(pluginContents).toContain("--daemon-timeout-ms 750");
    expect(pluginContents).toContain("--fail-open");

    const config = JSON.parse(await readFile(opencodeJson, "utf8")) as { plugin: string[] };
    expect(config.plugin).toContain(pluginFile);
  });

  it("is idempotent across repeated installs", async () => {
    const home = await createTempHome();
    const { opencodeJson, pluginFile } = paths(home);

    await installHooks({ configDir: home, sources: ["opencode"] });
    const [secondRun] = await installHooks({ configDir: home, sources: ["opencode"] });

    expect(secondRun?.changed).toBe(false);
    const config = JSON.parse(await readFile(opencodeJson, "utf8")) as { plugin: string[] };
    expect(config.plugin.filter((entry) => entry === pluginFile)).toHaveLength(1);
  });

  it("preserves existing opencode.json keys when adding the plugin entry", async () => {
    const home = await createTempHome();
    const { opencodeJson, pluginFile } = paths(home);
    await mkdir(join(home, ".config", "opencode"), { recursive: true });
    await writeFile(
      opencodeJson,
      JSON.stringify({ $schema: "https://opencode.ai/config.json", plugin: ["existing-plugin"], model: "x/y" }, null, 2),
      "utf8",
    );

    await installHooks({ configDir: home, sources: ["opencode"] });

    const config = JSON.parse(await readFile(opencodeJson, "utf8")) as Record<string, unknown>;
    expect(config.$schema).toBe("https://opencode.ai/config.json");
    expect(config.model).toBe("x/y");
    expect(config.plugin).toEqual(["existing-plugin", pluginFile]);
  });

  it("tolerates JSONC opencode.json with comments and trailing commas", async () => {
    const home = await createTempHome();
    const { opencodeJson, pluginFile } = paths(home);
    await mkdir(join(home, ".config", "opencode"), { recursive: true });
    await writeFile(
      opencodeJson,
      `{
  // user comment
  "plugin": [
    "existing-plugin", /* inline */
  ],
}
`,
      "utf8",
    );

    await installHooks({ configDir: home, sources: ["opencode"] });

    const config = JSON.parse(await readFile(opencodeJson, "utf8")) as { plugin: string[] };
    expect(config.plugin).toEqual(["existing-plugin", pluginFile]);
  });

  it("uninstall removes plugin file content and entry from opencode.json", async () => {
    const home = await createTempHome();
    const { opencodeJson, pluginFile } = paths(home);

    await installHooks({ configDir: home, sources: ["opencode"] });
    const adapter = getAdapter("opencode")!;
    const result = await adapter.uninstall({ configDir: home });

    expect(result.changed).toBe(true);
    await expect(readFile(pluginFile, "utf8")).resolves.toBe("");
    const config = JSON.parse(await readFile(opencodeJson, "utf8")) as Record<string, unknown>;
    expect(config.plugin).toBeUndefined();
  });

  it("detect reports installed only when both plugin file and registration are present", async () => {
    const home = await createTempHome();
    const adapter = getAdapter("opencode")!;

    const before = await adapter.detect({ configDir: home });
    expect(before.installed).toBe(false);

    await installHooks({ configDir: home, sources: ["opencode"] });
    const after = await adapter.detect({ configDir: home });
    expect(after.detected).toBe(true);
    expect(after.installed).toBe(true);
  });
});

describe("opencode JSONC helpers", () => {
  it("upsertPluginEntry skips when already present", () => {
    const raw = `${JSON.stringify({ plugin: ["/abs/path/memoryforhuman.ts"] }, null, 2)}\n`;
    expect(__testing.upsertPluginEntry(raw, "/abs/path/memoryforhuman.ts")).toBe(raw);
  });

  it("stripJsoncExtras removes line/block comments and trailing commas", () => {
    const input = `{ /* a */ "k": 1, // tail\n}`;
    expect(JSON.parse(__testing.stripJsoncExtras(input))).toEqual({ k: 1 });
  });
});
