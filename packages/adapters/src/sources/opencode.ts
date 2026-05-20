import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import type { HookAdapter } from "../index.js";

const SOURCE = "opencode" as const;
const DISPLAY_NAME = "OpenCode";
const PLUGIN_FILENAME = "memoryforhuman.ts";
const MANAGED_MARKER = "memoryforhuman managed plugin";

export const opencodeAdapter: HookAdapter = {
  source: SOURCE,
  displayName: DISPLAY_NAME,
  configPath: (configDir) => opencodeConfigPath(configDir),
  detect: async (options) => {
    const paths = opencodePaths(options.configDir);
    const detected = await pathExists(paths.opencodeDir);
    const pluginFileInstalled = await pluginFileIsManaged(paths.pluginFile);
    const registered = await pluginIsRegistered(paths.opencodeJson, paths.pluginFile);
    return {
      source: SOURCE,
      displayName: DISPLAY_NAME,
      detected,
      installed: pluginFileInstalled && registered,
      configPath: paths.opencodeJson,
    };
  },
  install: async (options) => {
    const paths = opencodePaths(options.configDir);
    const writeText = options.writeText ?? defaultWriteText;

    const pluginBefore = await readTextIfExists(paths.pluginFile);
    const pluginAfter = renderPluginFile();
    let changed = false;

    if (pluginBefore !== pluginAfter) {
      await mkdir(dirname(paths.pluginFile), { recursive: true });
      await writeSafely({ path: paths.pluginFile, before: pluginBefore, after: pluginAfter, writeText });
      changed = true;
    }

    const opencodeBefore = await readTextIfExists(paths.opencodeJson);
    const opencodeAfter = upsertPluginEntry(opencodeBefore, paths.pluginFile);

    if (opencodeBefore !== opencodeAfter) {
      await mkdir(dirname(paths.opencodeJson), { recursive: true });
      await writeSafely({ path: paths.opencodeJson, before: opencodeBefore, after: opencodeAfter, writeText });
      changed = true;
    }

    return { source: SOURCE, configPath: paths.opencodeJson, changed };
  },
  uninstall: async (options) => {
    const paths = opencodePaths(options.configDir);
    const writeText = options.writeText ?? defaultWriteText;

    let changed = false;
    const pluginBefore = await readTextIfExists(paths.pluginFile);

    if (pluginBefore && pluginBefore.includes(MANAGED_MARKER)) {
      await writeSafely({ path: paths.pluginFile, before: pluginBefore, after: "", writeText });
      changed = true;
    }

    const opencodeBefore = await readTextIfExists(paths.opencodeJson);

    if (opencodeBefore) {
      const opencodeAfter = removePluginEntry(opencodeBefore, paths.pluginFile);

      if (opencodeBefore !== opencodeAfter) {
        await writeSafely({ path: paths.opencodeJson, before: opencodeBefore, after: opencodeAfter, writeText });
        changed = true;
      }
    }

    return { source: SOURCE, configPath: paths.opencodeJson, changed };
  },
  healthCheck: async (options) => {
    const detection = await opencodeAdapter.detect(options);
    return { source: SOURCE, ok: true, installed: detection.installed, adapterVersion: "0.1.0" };
  },
  normalize: (payload) => ({ source: SOURCE, payload }),
  openSource: (provenance) => ({ status: "open_unavailable", provenance }),
};

interface OpencodePaths {
  opencodeDir: string;
  opencodeJson: string;
  pluginFile: string;
}

function opencodePaths(configDir: string): OpencodePaths {
  const opencodeDir = join(configDir, ".config", "opencode");
  return {
    opencodeDir,
    opencodeJson: join(opencodeDir, "opencode.json"),
    pluginFile: join(opencodeDir, "plugins", PLUGIN_FILENAME),
  };
}

function opencodeConfigPath(configDir: string): string {
  return opencodePaths(configDir).opencodeJson;
}

function renderPluginFile(): string {
  return `// ${MANAGED_MARKER} — do not edit by hand. Regenerate via \`memoryforhuman hooks install\`.
// This plugin forwards selected OpenCode session events to the local memoryforhuman daemon.
import type { Plugin } from "@opencode-ai/plugin";

const memoryforhuman: Plugin = async ({ $ }) => {
  const ingest = async (event: string, input: unknown) => {
    const payload = JSON.stringify({ event, input });
    try {
      await $\`echo \${payload} | memoryforhuman ingest --source opencode --event-json - --daemon-timeout-ms 750 --fail-open\`.quiet();
    } catch {
      // fail-open: ingestion failures must never block the agent loop.
    }
  };

  return {
    "session.idle": async (input) => {
      await ingest("session.idle", input);
    },
    "session.updated": async (input) => {
      await ingest("session.updated", input);
    },
  };
};

export default memoryforhuman;
`;
}

async function pluginFileIsManaged(path: string): Promise<boolean> {
  const contents = await readTextIfExists(path);
  return contents.includes(MANAGED_MARKER);
}

async function pluginIsRegistered(opencodeJsonPath: string, pluginFilePath: string): Promise<boolean> {
  const contents = await readTextIfExists(opencodeJsonPath);
  if (!contents) {
    return false;
  }
  const parsed = parseJsonc(contents);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return false;
  }
  const list = (parsed as Record<string, unknown>).plugin;
  if (!Array.isArray(list)) {
    return false;
  }
  return list.some((entry) => pluginSpecMatches(entry, pluginFilePath));
}

function upsertPluginEntry(rawConfig: string, pluginFilePath: string): string {
  const base = rawConfig ? safeParse(rawConfig) : {};
  const config = base && typeof base === "object" && !Array.isArray(base) ? (base as Record<string, unknown>) : {};
  const existing = Array.isArray(config.plugin) ? [...(config.plugin as unknown[])] : [];

  if (existing.some((entry) => pluginSpecMatches(entry, pluginFilePath))) {
    return rawConfig;
  }

  existing.push(pluginFilePath);
  config.plugin = existing;
  return `${JSON.stringify(config, null, 2)}\n`;
}

function removePluginEntry(rawConfig: string, pluginFilePath: string): string {
  const base = safeParse(rawConfig);
  if (!base || typeof base !== "object" || Array.isArray(base)) {
    return rawConfig;
  }
  const config = base as Record<string, unknown>;
  if (!Array.isArray(config.plugin)) {
    return rawConfig;
  }
  const filtered = (config.plugin as unknown[]).filter((entry) => !pluginSpecMatches(entry, pluginFilePath));
  if (filtered.length === (config.plugin as unknown[]).length) {
    return rawConfig;
  }
  if (filtered.length === 0) {
    delete config.plugin;
  } else {
    config.plugin = filtered;
  }
  return `${JSON.stringify(config, null, 2)}\n`;
}

function pluginSpecMatches(entry: unknown, pluginFilePath: string): boolean {
  if (typeof entry === "string") {
    return entry === pluginFilePath;
  }
  if (Array.isArray(entry) && entry.length >= 1 && typeof entry[0] === "string") {
    return entry[0] === pluginFilePath;
  }
  return false;
}

function safeParse(raw: string): unknown {
  const parsed = parseJsonc(raw);
  return parsed ?? {};
}

function parseJsonc(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return parseJsoncStripped(raw);
  }
}

function parseJsoncStripped(raw: string): unknown {
  try {
    return JSON.parse(stripJsoncExtras(raw));
  } catch {
    return undefined;
  }
}

function stripJsoncExtras(input: string): string {
  let out = "";
  let i = 0;
  let inString = false;
  let escape = false;

  while (i < input.length) {
    const ch = input[i]!;

    if (inString) {
      out += ch;
      if (escape) {
        escape = false;
      } else if (ch === "\\") {
        escape = true;
      } else if (ch === '"') {
        inString = false;
      }
      i += 1;
      continue;
    }

    if (ch === '"') {
      inString = true;
      out += ch;
      i += 1;
      continue;
    }

    if (ch === "/" && input[i + 1] === "/") {
      while (i < input.length && input[i] !== "\n") {
        i += 1;
      }
      continue;
    }

    if (ch === "/" && input[i + 1] === "*") {
      i += 2;
      while (i < input.length && !(input[i] === "*" && input[i + 1] === "/")) {
        i += 1;
      }
      i += 2;
      continue;
    }

    out += ch;
    i += 1;
  }

  return out.replace(/,(\s*[}\]])/g, "$1");
}

async function readTextIfExists(path: string): Promise<string> {
  try {
    return await readFile(path, "utf8");
  } catch (error) {
    if (error instanceof Error && "code" in error && (error as NodeJS.ErrnoException).code === "ENOENT") {
      return "";
    }
    throw error;
  }
}

async function pathExists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch (error) {
    if (error instanceof Error && "code" in error && (error as NodeJS.ErrnoException).code === "ENOENT") {
      return false;
    }
    throw error;
  }
}

async function writeSafely(options: {
  path: string;
  before: string;
  after: string;
  writeText: (path: string, contents: string) => Promise<void>;
}): Promise<void> {
  if (options.before === options.after) {
    return;
  }
  try {
    await options.writeText(options.path, options.after);
  } catch (error) {
    await defaultWriteText(options.path, options.before);
    throw error;
  }
}

async function defaultWriteText(path: string, contents: string): Promise<void> {
  await writeFile(path, contents, "utf8");
}

export const __testing = { upsertPluginEntry, removePluginEntry, parseJsonc, stripJsoncExtras };
