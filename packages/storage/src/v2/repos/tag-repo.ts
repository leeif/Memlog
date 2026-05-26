import type BetterSqlite3 from "better-sqlite3";
import {
  CanonicalTagNameSchema,
  CanonicalTagSchema,
  CanonicalTagStatusSchema,
  TagNamespaceSchema,
  type CanonicalTag,
  type CanonicalTagStatus,
  type FragmentId,
  type TagNamespace,
} from "@memoryforhuman/core";

function rowToCanonicalTag(row: Record<string, unknown>): CanonicalTag {
  return CanonicalTagSchema.parse({
    id: Number(row.id),
    name: row.name,
    namespace: row.namespace,
    status: row.status,
    fragment_count: Number(row.fragment_count ?? 0),
    last_seen_at: (row.last_seen_at as string | null) ?? null,
    created_at: row.created_at,
  });
}

export class TagRepo {
  private readonly findByNameStmt: BetterSqlite3.Statement;
  private readonly insertCanonicalStmt: BetterSqlite3.Statement;
  private readonly findByIdStmt: BetterSqlite3.Statement;
  private readonly resolveAliasStmt: BetterSqlite3.Statement;
  private readonly upsertAliasStmt: BetterSqlite3.Statement;
  private readonly linkFragmentStmt: BetterSqlite3.Statement;
  private readonly existsLinkStmt: BetterSqlite3.Statement;
  private readonly bumpCountStmt: BetterSqlite3.Statement;
  private readonly bumpLastSeenStmt: BetterSqlite3.Statement;
  private readonly listActiveStmt: BetterSqlite3.Statement;
  private readonly listActiveByNsStmt: BetterSqlite3.Statement;
  private readonly setStatusStmt: BetterSqlite3.Statement;

  constructor(private readonly db: BetterSqlite3.Database) {
    this.findByNameStmt = db.prepare("SELECT * FROM canonical_tags WHERE name = ?");
    this.findByIdStmt = db.prepare("SELECT * FROM canonical_tags WHERE id = ?");
    this.insertCanonicalStmt = db.prepare(
      "INSERT INTO canonical_tags (name, namespace, status) VALUES (?, ?, 'active')",
    );
    this.resolveAliasStmt = db.prepare(`
      SELECT ct.* FROM tag_aliases ta
      JOIN canonical_tags ct ON ct.id = ta.canonical_tag_id
      WHERE ta.raw_tag = ?
    `);
    this.upsertAliasStmt = db.prepare(`
      INSERT INTO tag_aliases (raw_tag, canonical_tag_id, confidence)
      VALUES (?, ?, ?)
      ON CONFLICT(raw_tag) DO UPDATE SET canonical_tag_id = excluded.canonical_tag_id, confidence = excluded.confidence
    `);
    this.linkFragmentStmt = db.prepare(
      "INSERT OR IGNORE INTO fragment_tags (fragment_id, canonical_tag_id) VALUES (?, ?)",
    );
    this.existsLinkStmt = db.prepare(
      "SELECT 1 FROM fragment_tags WHERE fragment_id = ? AND canonical_tag_id = ?",
    );
    this.bumpCountStmt = db.prepare(
      "UPDATE canonical_tags SET fragment_count = fragment_count + 1 WHERE id = ?",
    );
    this.bumpLastSeenStmt = db.prepare(
      "UPDATE canonical_tags SET last_seen_at = ? WHERE id = ?",
    );
    this.listActiveStmt = db.prepare(`
      SELECT * FROM canonical_tags WHERE status = 'active'
      ORDER BY fragment_count DESC LIMIT ?
    `);
    this.listActiveByNsStmt = db.prepare(`
      SELECT * FROM canonical_tags WHERE status = 'active' AND namespace = ?
      ORDER BY fragment_count DESC LIMIT ?
    `);
    this.setStatusStmt = db.prepare("UPDATE canonical_tags SET status = ? WHERE id = ?");
  }

  findByName(name: string): CanonicalTag | null {
    CanonicalTagNameSchema.parse(name);
    const row = this.findByNameStmt.get(name) as Record<string, unknown> | undefined;
    return row ? rowToCanonicalTag(row) : null;
  }

  createCanonical(args: { name: string; namespace: TagNamespace }): CanonicalTag {
    CanonicalTagNameSchema.parse(args.name);
    TagNamespaceSchema.parse(args.namespace);
    const info = this.insertCanonicalStmt.run(args.name, args.namespace);
    const row = this.findByIdStmt.get(info.lastInsertRowid) as Record<string, unknown>;
    return rowToCanonicalTag(row);
  }

  resolveAlias(rawTag: string): CanonicalTag | null {
    const row = this.resolveAliasStmt.get(rawTag) as Record<string, unknown> | undefined;
    return row ? rowToCanonicalTag(row) : null;
  }

  upsertAlias(args: { rawTag: string; canonicalTagId: number; confidence: number }): void {
    if (args.confidence < 0 || args.confidence > 1) {
      throw new Error("confidence must be in [0,1]");
    }
    this.upsertAliasStmt.run(args.rawTag, args.canonicalTagId, args.confidence);
  }

  linkFragment(args: { fragmentId: FragmentId; canonicalTagId: number }): void {
    const wasNew = !this.existsLinkStmt.get(args.fragmentId, args.canonicalTagId);
    const info = this.linkFragmentStmt.run(args.fragmentId, args.canonicalTagId);
    if (wasNew && info.changes > 0) {
      this.bumpCountStmt.run(args.canonicalTagId);
    }
  }

  bumpLastSeen(args: { canonicalTagId: number; at: string }): void {
    this.bumpLastSeenStmt.run(args.at, args.canonicalTagId);
  }

  listActive(args: { namespace?: TagNamespace; limit: number }): CanonicalTag[] {
    const rows = args.namespace
      ? (this.listActiveByNsStmt.all(args.namespace, args.limit) as Array<Record<string, unknown>>)
      : (this.listActiveStmt.all(args.limit) as Array<Record<string, unknown>>);
    return rows.map(rowToCanonicalTag);
  }

  setStatus(args: { canonicalTagId: number; status: CanonicalTagStatus }): void {
    CanonicalTagStatusSchema.parse(args.status);
    this.setStatusStmt.run(args.status, args.canonicalTagId);
  }
}
