import { opencodeAdapter } from "./sources/opencode.js";

export type SourceId = "opencode";

export interface AdapterOptions {
  configDir: string;
  writeText?: WriteText;
  cliBinPath?: string;
}

export type WriteText = (path: string, contents: string) => Promise<void>;

export interface HookDetection {
  source: SourceId;
  displayName: string;
  detected: boolean;
  installed: boolean;
  configPath: string;
}

export interface HookHealth {
  source: SourceId;
  ok: boolean;
  installed: boolean;
  adapterVersion: string;
}

export interface HookInstallResult {
  source: SourceId;
  configPath: string;
  changed: boolean;
}

export interface HookAdapter {
  source: SourceId;
  displayName: string;
  configPath(configDir: string): string;
  detect(options: AdapterOptions): Promise<HookDetection>;
  install(options: AdapterOptions): Promise<HookInstallResult>;
  uninstall(options: AdapterOptions): Promise<HookInstallResult>;
  healthCheck(options: AdapterOptions): Promise<HookHealth>;
}

export interface InstallHooksOptions {
  configDir: string;
  sources: SourceId[];
  writeText?: WriteText;
  cliBinPath?: string;
}

const adapters: HookAdapter[] = [opencodeAdapter];

export function getSupportedAdapters(): HookAdapter[] {
  return adapters;
}

export function getAdapter(source: SourceId): HookAdapter | undefined {
  return adapters.find((a) => a.source === source);
}

function requireAdapter(source: SourceId): HookAdapter {
  const adapter = getAdapter(source);
  if (!adapter) throw new Error(`unsupported_source:${source}`);
  return adapter;
}

export async function installHooks(options: InstallHooksOptions): Promise<HookInstallResult[]> {
  const out: HookInstallResult[] = [];
  for (const src of options.sources) {
    const adapter = requireAdapter(src);
    out.push(
      await adapter.install({
        configDir: options.configDir,
        ...(options.writeText ? { writeText: options.writeText } : {}),
        ...(options.cliBinPath ? { cliBinPath: options.cliBinPath } : {}),
      }),
    );
  }
  return out;
}

export { opencodeAdapter };
