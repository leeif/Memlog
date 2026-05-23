import { readFile } from "node:fs/promises";
import { join } from "node:path";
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
  const auth = JSON.parse(await readFile(join(appDir, "auth.json"), "utf8")) as unknown;
  return CopilotAuthSchema.parse(auth);
}
