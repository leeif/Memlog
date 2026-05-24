import { createHash } from "node:crypto";

import {
  RawMemorySchema,
  registerSource,
  hasSource,
  type RawMemory,
} from "@memoryforhuman/core";

import type { MemorySource, NormalizeCtx } from "../memory-source.js";

const SOURCE_ID = "file";

const SUPPORTED_EXTENSIONS = new Set([".md", ".txt"]);

function extOf(path: string): string {
  const idx = path.lastIndexOf(".");
  return idx >= 0 ? path.slice(idx).toLowerCase() : "";
}

function sha256Hex(content: string | Buffer): string {
  const hash = createHash("sha256");
  hash.update(typeof content === "string" ? content : Uint8Array.from(content));
  return hash.digest("hex");
}

export interface FileSourcePayload {
  path: string;
  content: string;
  mime?: string;
  // Optional pre-computed blob ref (CLI puts the blob, hands ref+sha to normalize).
  content_ref?: string;
  sha256?: string;
}

const fileSource: MemorySource = {
  id: SOURCE_ID,
  normalize(payloadIn: unknown, ctx: NormalizeCtx): RawMemory[] {
    if (!payloadIn || typeof payloadIn !== "object") return [];
    const payload = payloadIn as Partial<FileSourcePayload>;
    const path = typeof payload.path === "string" ? payload.path : undefined;
    const content = typeof payload.content === "string" ? payload.content : undefined;

    if (!path || content === undefined) return [];

    const ext = extOf(path);
    if (!SUPPORTED_EXTENSIONS.has(ext)) {
      return [];
    }

    const digest = payload.sha256 ?? sha256Hex(content);
    const contentRef = payload.content_ref;
    if (!contentRef) {
      // Caller (CLI) must have written the blob via putBlob and passed ref+sha.
      throw new Error("file MemorySource: payload.content_ref is required (CLI must putBlob first)");
    }

    const nowIso = (ctx.now?.() ?? new Date()).toISOString();

    return [
      RawMemorySchema.parse({
        id: `raw-${SOURCE_ID}-${digest.slice(0, 16)}`,
        ts: nowIso,
        ingested_at: nowIso,
        source: SOURCE_ID,
        source_session_id: `file:${digest.slice(0, 16)}`,
        actor: "file",
        kind: "document",
        content_ref: contentRef,
        meta: {
          path,
          sha256: digest,
          ...(payload.mime ? { mime: payload.mime } : {}),
        },
      }),
    ];
  },
  idempotencyKey(payloadIn: unknown): string | undefined {
    if (!payloadIn || typeof payloadIn !== "object") return undefined;
    const payload = payloadIn as Partial<FileSourcePayload>;
    const content = typeof payload.content === "string" ? payload.content : undefined;
    if (content === undefined) return undefined;
    const digest = payload.sha256 ?? sha256Hex(content);
    return `${SOURCE_ID}:${digest}`;
  },
};

if (!hasSource(SOURCE_ID)) {
  registerSource(fileSource);
}

export const SUPPORTED_FILE_EXTENSIONS = SUPPORTED_EXTENSIONS;

export default fileSource;
