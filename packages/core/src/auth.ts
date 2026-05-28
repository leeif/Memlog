import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

export interface AuthConfig {
  provider: string;
  accessToken: string;
  refreshToken?: string;
  expiresAt?: string;
}

// Lives in @memlog/core (not @memlog/cli) so lower-level packages like
// @memlog/llm can read auth without depending on the CLI. @memlog/cli
// re-exports these for backward compatibility.
export async function loadAuth(appDir: string): Promise<AuthConfig | null> {
  const authPath = join(appDir, "auth.json");

  try {
    const content = await readFile(authPath, "utf8");
    return JSON.parse(content) as AuthConfig;
  } catch (error) {
    if (
      error instanceof Error &&
      "code" in error &&
      (error as NodeJS.ErrnoException).code === "ENOENT"
    ) {
      return null;
    }
    throw error;
  }
}

export async function saveAuth(appDir: string, config: AuthConfig): Promise<void> {
  const authPath = join(appDir, "auth.json");

  await mkdir(dirname(authPath), { recursive: true });
  await writeFile(authPath, JSON.stringify(config, null, 2), "utf8");
}
