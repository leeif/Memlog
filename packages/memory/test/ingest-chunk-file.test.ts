import { describe, expect, it } from "vitest";
import { chunkFile } from "../src/ingest/chunk-file.js";

describe("chunkFile (P1V25)", () => {
  it("AC-P1V25.4: markdown with three ## sections → three fragments with heading", () => {
    const md = "## Alpha\nbody A\n\n## Beta\nbody B\n\n## Gamma\nbody C\n";
    const out = chunkFile({ filePath: "/x.md", content: md, fileType: "markdown" });
    expect(out).toHaveLength(3);
    expect(out[0].provenance.heading).toBe("Alpha");
    expect(out[1].provenance.heading).toBe("Beta");
    expect(out[2].provenance.heading).toBe("Gamma");
  });

  it("AC-P1V25.5: TS file with two top-level functions → two fragments with symbol_name + line_span", () => {
    const ts = [
      "export function alpha() {",
      "  return 1;",
      "}",
      "",
      "function beta(x: number) {",
      "  return x + 1;",
      "}",
      "",
    ].join("\n");
    const out = chunkFile({ filePath: "/x.ts", content: ts, fileType: "code", codeLang: "ts" });
    expect(out).toHaveLength(2);
    expect(out[0].provenance.symbol_name).toBe("alpha");
    expect(out[1].provenance.symbol_name).toBe("beta");
    expect(out[0].provenance.line_span?.[0]).toBe(1);
    expect(out[1].provenance.line_span?.[0]).toBe(5);
  });

  it("AC-P1V25.6: JSON config → one fragment per top-level key", () => {
    const json = JSON.stringify({ name: "app", port: 8080, db: { host: "x" } }, null, 2);
    const out = chunkFile({ filePath: "/cfg.json", content: json, fileType: "config" });
    expect(out).toHaveLength(3);
    const syms = out.map((c) => c.provenance.symbol_name).sort();
    expect(syms).toEqual(["db", "name", "port"]);
  });

  it("AC-P1V25.7: plain text produces sentence-overlapping chunks", () => {
    const sentences = Array.from(
      { length: 50 },
      (_, i) => `This is sentence number ${i} with some words.`,
    );
    const content = sentences.join(" ");
    const out = chunkFile({ filePath: "/x.txt", content, fileType: "text" });
    expect(out.length).toBeGreaterThan(1);
    for (const c of out) {
      const approx = Math.ceil(c.text.length / 4);
      expect(approx).toBeLessThanOrEqual(450);
    }
  });
});
