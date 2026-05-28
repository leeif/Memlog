import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { FragmentRepo, TagRepo, openMemoryDb, type MemoryDbHandle } from "../src/index.js";
import type { Fragment } from "@memlog/core";

const ISO = "2026-05-25T10:00:00Z";

function ulid(suffix: string): string {
  const pad = suffix.padStart(26, "Z").toUpperCase().replace(/[ILOU]/g, "Z");
  return pad.slice(0, 26);
}

function makeFragment(overrides: Partial<Fragment> = {}): Fragment {
  return {
    id: ulid("01HZX5KQABCDEFGHJKMNPQRSTV"),
    content: "hello world",
    source_type: "conversation",
    trust: 0.9,
    status: "active",
    occurred_at: null,
    observed_at: ISO,
    prev_id: null,
    next_id: null,
    supersedes: null,
    superseded_by: null,
    provenance: {
      source_type: "conversation",
      session_id: "s1",
      turn_id: 1,
      speaker: "user",
    },
    raw_tags: ["topic:auth"],
    accessed_count: 0,
    last_accessed_at: null,
    created_at: ISO,
    ...overrides,
  };
}

let tmpRoot: string;
let handle: MemoryDbHandle;
let repo: FragmentRepo;
let tagRepo: TagRepo;

beforeEach(() => {
  tmpRoot = mkdtempSync(join(tmpdir(), "memlog-fragrepo-"));
  handle = openMemoryDb({ appDir: join(tmpRoot, "app"), embedding: { enable: false } });
  repo = new FragmentRepo(handle.db);
  tagRepo = new TagRepo(handle.db);
});

afterEach(() => {
  try {
    handle.close();
  } catch {
    void 0;
  }
  rmSync(tmpRoot, { recursive: true, force: true });
});

describe("FragmentRepo (P0V28)", () => {
  it("AC-P0V28.1: insert + getById round-trips embedding + provenance + raw_tags", () => {
    const emb = new Float32Array([0.1, 0.2, 0.3]);
    const id = ulid("01HZX5AAAAAAAAAAAAAAAAAAAA");
    const f = makeFragment({
      id,
      embedding: emb,
      provenance: {
        source_type: "file",
        file_path: "src/a.ts",
        line_span: [1, 5],
      },
      raw_tags: ["topic:auth", "tech:jwt"],
    });
    repo.insert(f);
    const got = repo.getById(id);
    expect(got).not.toBeNull();
    expect(got!.id).toBe(id);
    expect(got!.provenance).toEqual(f.provenance);
    expect(got!.raw_tags).toEqual(f.raw_tags);
    expect(got!.embedding).toBeInstanceOf(Float32Array);
    for (let i = 0; i < emb.length; i++) {
      expect(Math.abs(got!.embedding![i] - emb[i])).toBeLessThan(1e-7);
    }
  });

  it("getById returns null for unknown id", () => {
    expect(repo.getById(ulid("01HZX5BBBBBBBBBBBBBBBBBBBB"))).toBeNull();
  });

  it("AC-P0V28.2: listByTag filters by status + joins fragment_tags + orders observed_at DESC", () => {
    const tag = tagRepo.createCanonical({ name: "topic:auth", namespace: "topic" });
    const ids = [
      ulid("01HZX5C1AAAAAAAAAAAAAAAAAA"),
      ulid("01HZX5C2BBBBBBBBBBBBBBBBBB"),
      ulid("01HZX5C3CCCCCCCCCCCCCCCCCC"),
    ];
    repo.insert(makeFragment({ id: ids[0], observed_at: "2026-05-23T10:00:00Z", status: "active" }));
    repo.insert(makeFragment({ id: ids[1], observed_at: "2026-05-25T10:00:00Z", status: "active" }));
    repo.insert(
      makeFragment({ id: ids[2], observed_at: "2026-05-24T10:00:00Z", status: "superseded" }),
    );
    for (const id of ids) tagRepo.linkFragment({ fragmentId: id, canonicalTagId: tag.id });
    const got = repo.listByTag({ canonicalTagId: tag.id, status: "active", limit: 50 });
    expect(got.map((f) => f.id)).toEqual([ids[1], ids[0]]);
  });

  it("AC-P0V28.3: updateStatus sets status + superseded_by in one statement", () => {
    const a = ulid("01HZX5D1AAAAAAAAAAAAAAAAAA");
    const b = ulid("01HZX5D2BBBBBBBBBBBBBBBBBB");
    repo.insert(makeFragment({ id: a }));
    repo.insert(makeFragment({ id: b }));
    repo.updateStatus({ id: a, status: "superseded", supersededBy: b });
    const got = repo.getById(a)!;
    expect(got.status).toBe("superseded");
    expect(got.superseded_by).toBe(b);
  });

  it("incrementAccessCount bumps the counter", () => {
    const id = ulid("01HZX5E1AAAAAAAAAAAAAAAAAA");
    repo.insert(makeFragment({ id }));
    repo.incrementAccessCount(id);
    repo.incrementAccessCount(id);
    expect(repo.getById(id)!.accessed_count).toBe(2);
  });

  it("AC-6.9: incrementAccessCount also writes fragments.last_accessed_at", () => {
    const id = ulid("01HZX5E2AAAAAAAAAAAAAAAAAA");
    repo.insert(makeFragment({ id }));
    const before = handle.db
      .prepare("SELECT last_accessed_at FROM fragments WHERE id = ?")
      .get(id) as { last_accessed_at: string | null };
    expect(before.last_accessed_at).toBeNull();
    repo.incrementAccessCount(id);
    const after = handle.db
      .prepare("SELECT last_accessed_at FROM fragments WHERE id = ?")
      .get(id) as { last_accessed_at: string | null };
    expect(after.last_accessed_at).not.toBeNull();
    expect(typeof after.last_accessed_at).toBe("string");
  });

  it("listByTimeRange orders ASC and filters status", () => {
    const a = ulid("01HZX5F1AAAAAAAAAAAAAAAAAA");
    const b = ulid("01HZX5F2BBBBBBBBBBBBBBBBBB");
    repo.insert(makeFragment({ id: a, observed_at: "2026-05-23T10:00:00Z", status: "active" }));
    repo.insert(makeFragment({ id: b, observed_at: "2026-05-25T10:00:00Z", status: "active" }));
    const r = repo.listByTimeRange({ from: "2026-05-22T00:00:00Z", to: "2026-05-26T00:00:00Z" });
    expect(r.map((f) => f.id)).toEqual([a, b]);
  });

  it("AC-P0V28.13: insert validates with Zod (rejects bad trust)", () => {
    expect(() => repo.insert(makeFragment({ trust: 2 as number }))).toThrow();
  });

  it("searchByKeyword: BM25 ranks more-relevant English fragments first", () => {
    // distinct ulid suffixes so ids differ
    repo.insert(makeFragment({ id: "01HZX5KQABCDEFGHJKMNPQR001", content: "the quick brown fox" }));
    repo.insert(makeFragment({ id: "01HZX5KQABCDEFGHJKMNPQR002", content: "authentication flow with jwt tokens" }));
    repo.insert(makeFragment({ id: "01HZX5KQABCDEFGHJKMNPQR003", content: "jwt jwt jwt and tokens tokens" }));
    const hits = repo.searchByKeyword({ query: "jwt tokens", limit: 10 });
    expect(hits.length).toBeGreaterThanOrEqual(2);
    // the fragment that mentions jwt+tokens repeatedly should outrank the single-mention one
    expect(hits[0].fragment.id).toBe("01HZX5KQABCDEFGHJKMNPQR003");
    expect(hits.every((h) => h.fragment.id !== "01HZX5KQABCDEFGHJKMNPQR001")).toBe(true);
  });

  it("searchByKeyword: CJK substring queries match (trigram tokenizer)", () => {
    repo.insert(makeFragment({ id: "01HZX5KQABCDEFGHJKMNPQR010", content: "今天讨论了认证流程和登录策略" }));
    repo.insert(makeFragment({ id: "01HZX5KQABCDEFGHJKMNPQR011", content: "另外一个完全不相关的对话内容" }));
    const hits = repo.searchByKeyword({ query: "认证流程", limit: 10 });
    expect(hits.length).toBe(1);
    expect(hits[0].fragment.id).toBe("01HZX5KQABCDEFGHJKMNPQR010");
  });

  it("searchByKeyword: empty / whitespace query returns []", () => {
    repo.insert(makeFragment({ id: "01HZX5KQABCDEFGHJKMNPQR020", content: "anything" }));
    expect(repo.searchByKeyword({ query: "", limit: 10 })).toEqual([]);
    expect(repo.searchByKeyword({ query: "   ", limit: 10 })).toEqual([]);
  });
});
