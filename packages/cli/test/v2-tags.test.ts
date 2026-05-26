import { describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { main } from "../src/entry.js";

describe("P3V22 — memo tags", () => {
  it("AC-P3V22.5: --status cold --limit 5 calls correct URL + prints table", async () => {
    const appDir = mkdtempSync(join(tmpdir(), "mfh-cli-"));
    let out = "";
    let url = "";
    const f: typeof fetch = async (input) => {
      url = typeof input === "string" ? input : (input as URL).toString();
      return new Response(
        JSON.stringify({
          tags: [
            {
              id: 1,
              name: "topic:rust",
              namespace: "topic",
              status: "cold",
              fragment_count: 2,
              last_seen_at: "2026-05-25T00:00:00Z",
              created_at: "2026-05-20T00:00:00Z",
            },
          ],
        }),
        { status: 200 },
      );
    };
    const code = await main(["tags", "--status", "cold", "--limit", "5", "--app-dir", appDir], {
      env: { MEMORYFORHUMAN_APP_DIR: appDir },
      stdout: { write: (s) => { out += s; return true; } },
      stderr: { write: () => true },
      fetch: f,
      daemonUrl: "http://t",
    });
    expect(code).toBe(0);
    expect(url).toBe("http://t/v2/tags?status=cold&limit=5");
    expect(out).toContain("name\tstatus\tfragment_count\tlast_seen");
    expect(out).toContain("topic:rust");
    rmSync(appDir, { recursive: true, force: true });
  });
});
