import { loadAuth } from "@memlog/core/auth.js";
import { z } from "zod";

const CopilotAuthSchema = z.object({
  provider: z.literal("github-copilot"),
  accessToken: z.string().min(1),
});

export interface GitHubCopilotAuth {
  provider: "github-copilot";
  accessToken: string;
}

export async function loadGitHubCopilotAuth(appDir: string): Promise<GitHubCopilotAuth> {
  const stored = await loadAuth(appDir);
  if (!stored) {
    throw new Error("auth file not found");
  }
  return CopilotAuthSchema.parse(stored);
}
