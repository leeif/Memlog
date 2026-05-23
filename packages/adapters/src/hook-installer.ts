/**
 * HookInstaller — installs a source's IDE/CLI plugin hook (e.g. writes the
 * OpenCode plugin file). Optional companion to a MemorySource; sources that
 * have no hook (e.g. ad-hoc file ingest) simply do not implement this.
 */
export interface HookInstaller {
  id: string;
  install(): Promise<void>;
  uninstall(): Promise<void>;
  status(): Promise<"installed" | "missing" | "broken">;
}
