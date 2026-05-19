import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

export interface AuthConfig {
  provider: string;
  accessToken: string;
  refreshToken?: string;
  expiresAt?: string;
}

/**
 * Load auth configuration from appDir/auth.json.
 * Returns null if the file does not exist.
 */
export async function loadAuth(appDir: string): Promise<AuthConfig | null> {
  const authPath = join(appDir, "auth.json");

  try {
    const content = await readFile(authPath, "utf8");
    return JSON.parse(content) as AuthConfig;
  } catch (error) {
    if (
      error instanceof Error &&
      "code" in error &&
      error.code === "ENOENT"
    ) {
      return null;
    }
    throw error;
  }
}

/**
 * Save auth configuration to appDir/auth.json.
 * Creates the directory if it doesn't exist.
 */
export async function saveAuth(appDir: string, config: AuthConfig): Promise<void> {
  const authPath = join(appDir, "auth.json");

  await mkdir(dirname(authPath), { recursive: true });
  await writeFile(authPath, JSON.stringify(config, null, 2), "utf8");
}
