import type { Database } from "better-sqlite3";
import type { Migration } from "./index.js";

export const migration005: Migration<unknown> = {
  id: 5,
  name: "canonical_tag_embedding",
  up(db: Database): void {
    db.exec("ALTER TABLE canonical_tags ADD COLUMN embedding BLOB");
  },
};
