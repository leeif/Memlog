import { createManagedHookAdapter, type HookAdapter } from "../index.js";

const baseAdapter = createManagedHookAdapter("claude-code", "Claude Code");

export const claudeCodeAdapter: HookAdapter = {
  ...baseAdapter,
  openSource: (provenance) => {
    const transcriptPath = typeof provenance.transcriptPath === "string" ? provenance.transcriptPath : undefined;

    if (!transcriptPath) {
      return { status: "open_unavailable", provenance };
    }

    return { status: "open_available", command: "open", args: [transcriptPath], provenance };
  },
};
