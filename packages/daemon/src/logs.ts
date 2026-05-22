import { readFile } from "node:fs/promises";

export async function readRecentLogLines(path: string | undefined, maxLines = 20): Promise<string[]> {
  if (!path) return [];
  try {
    const text = await readFile(path, "utf8");
    return text.trimEnd().split("\n").filter(Boolean).slice(-maxLines);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
}
