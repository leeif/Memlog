import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import BetterSqlite3 from "better-sqlite3";
import * as sqliteVec from "sqlite-vec";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  EmbeddingConfigError,
  VectorUnavailableError,
  openMemoryDb,
  type MemoryDbHandle,
} from "../src/index.js";

function extensionLoadable(): boolean {
  try {
    const db = new BetterSqlite3(":memory:");
    sqliteVec.load(db);
    db.close();
    return true;
  } catch {
    return false;
  }
}

const HAS_VEC = extensionLoadable();

let tmpRoot: string;
let handle: MemoryDbHandle;

beforeEach(() => {
  tmpRoot = mkdtempSync(join(tmpdir(), "memforh-v26-"));
});

afterEach(() => {
  try {
    handle?.close();
  } catch {
    void 0;
  }
  rmSync(tmpRoot, { recursive: true, force: true });
});

describe("EmbeddingIndex (P0V26)", () => {
  it.skipIf(!HAS_VEC)(
    "Scenario P0V26.5: openMemoryDb (local) creates embedding_index with dim=768",
    () => {
      handle = openMemoryDb({
        appDir: join(tmpRoot, "app"),
        embedding: { enable: true, provider: "local" },
      });
      const row = handle.db
        .prepare(
          "SELECT name FROM sqlite_master WHERE type='table' AND name='embedding_index'",
        )
        .get();
      expect(row).toBeTruthy();
      expect(handle.embeddingSpec?.dimensions).toBe(768);
    },
  );

  it.skipIf(!HAS_VEC)("upsert/count/delete round-trip", () => {
    handle = openMemoryDb({
      appDir: join(tmpRoot, "app"),
      embedding: { enable: true, provider: "local" },
    });
    const vec = new Float32Array(768);
    for (let i = 0; i < 768; i++) vec[i] = (i % 7) * 0.01;
    handle.embeddingIndex.upsert("frag1", vec);
    expect(handle.embeddingIndex.count()).toBe(1);
    handle.embeddingIndex.upsert("frag1", vec);
    expect(handle.embeddingIndex.count()).toBe(1);
    handle.embeddingIndex.delete("frag1");
    expect(handle.embeddingIndex.count()).toBe(0);
  });

  it.skipIf(!HAS_VEC)("upsert rejects wrong-dim vectors with EmbeddingConfigError", () => {
    handle = openMemoryDb({
      appDir: join(tmpRoot, "app"),
      embedding: { enable: true, provider: "local" },
    });
    const wrong = new Float32Array(512);
    expect(() => handle.embeddingIndex.upsert("frag1", wrong)).toThrowError(
      EmbeddingConfigError,
    );
    expect(() => handle.embeddingIndex.upsert("frag1", wrong)).toThrowError(
      /512.*768|768.*512/,
    );
  });

  it.skipIf(!HAS_VEC)("searchTopK returns nearest fragments", () => {
    handle = openMemoryDb({
      appDir: join(tmpRoot, "app"),
      embedding: { enable: true, provider: "local" },
    });
    const a = new Float32Array(768);
    a[0] = 1;
    const b = new Float32Array(768);
    b[1] = 1;
    const c = new Float32Array(768);
    c[2] = 1;
    handle.embeddingIndex.upsert("a", a);
    handle.embeddingIndex.upsert("b", b);
    handle.embeddingIndex.upsert("c", c);
    const results = handle.embeddingIndex.searchTopK({ query: a, k: 2 });
    expect(results).toHaveLength(2);
    expect(results[0].fragmentId).toBe("a");
  });

  it.skipIf(!HAS_VEC)("searchTopK with filterFragmentIds restricts results", () => {
    handle = openMemoryDb({
      appDir: join(tmpRoot, "app"),
      embedding: { enable: true, provider: "local" },
    });
    const a = new Float32Array(768);
    a[0] = 1;
    const b = new Float32Array(768);
    b[0] = 0.9;
    const c = new Float32Array(768);
    c[0] = 0.8;
    handle.embeddingIndex.upsert("a", a);
    handle.embeddingIndex.upsert("b", b);
    handle.embeddingIndex.upsert("c", c);
    const results = handle.embeddingIndex.searchTopK({
      query: a,
      k: 3,
      filterFragmentIds: ["b", "c"],
    });
    const ids = results.map((r) => r.fragmentId).sort();
    expect(ids).toEqual(["b", "c"]);
  });

  it("embedding disabled: EmbeddingIndex methods throw VectorUnavailableError", () => {
    handle = openMemoryDb({
      appDir: join(tmpRoot, "app"),
      embedding: { enable: false },
    });
    expect(() => handle.embeddingIndex.count()).toThrowError(
      VectorUnavailableError,
    );
    expect(() =>
      handle.embeddingIndex.upsert("x", new Float32Array(768)),
    ).toThrowError(VectorUnavailableError);
    expect(() => handle.embeddingIndex.delete("x")).toThrowError(
      VectorUnavailableError,
    );
    expect(() =>
      handle.embeddingIndex.searchTopK({
        query: new Float32Array(768),
        k: 1,
      }),
    ).toThrowError(VectorUnavailableError);
    expect(handle.embeddingSpec).toBeNull();
    const row = handle.db
      .prepare(
        "SELECT name FROM sqlite_master WHERE type='table' AND name='embedding_index'",
      )
      .get();
    expect(row).toBeUndefined();
  });
});
