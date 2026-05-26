import type { FileProvenance } from "@memoryforhuman/core";

export type FileType = "markdown" | "mdx" | "code" | "config" | "text";
export type CodeLang = "ts" | "tsx" | "js" | "jsx" | "py" | "rs" | "go";

export interface ChunkFileInput {
  filePath: string;
  content: string;
  fileType: FileType;
  codeLang?: CodeLang;
  revision?: string;
}

export interface FileChunk {
  text: string;
  provenance: FileProvenance;
}

const APPROX_TOKENS_PER_CHAR = 1 / 4;
const MAX_TOKENS = 400;
const MIN_TOKENS = 150;

function approxTokens(s: string): number {
  return Math.ceil(s.length * APPROX_TOKENS_PER_CHAR);
}

export function chunkFile(input: ChunkFileInput): FileChunk[] {
  switch (input.fileType) {
    case "markdown":
    case "mdx":
      return chunkMarkdown(input);
    case "code":
      return chunkCode(input);
    case "config":
      return chunkConfig(input);
    case "text":
    default:
      return chunkText(input);
  }
}

function makeProv(input: ChunkFileInput, extra: Partial<FileProvenance> = {}): FileProvenance {
  return {
    source_type: "file",
    file_path: input.filePath,
    ...(input.revision ? { revision: input.revision } : {}),
    ...extra,
  };
}

function chunkMarkdown(input: ChunkFileInput): FileChunk[] {
  const lines = input.content.split("\n");
  const sections: Array<{ heading: string; body: string[] }> = [];
  let current: { heading: string; body: string[] } | null = null;
  for (const line of lines) {
    const m = /^(#{1,6})\s+(.+)$/.exec(line);
    if (m) {
      if (current) sections.push(current);
      current = { heading: m[2].trim(), body: [] };
    } else if (current) {
      current.body.push(line);
    }
  }
  if (current) sections.push(current);

  if (sections.length === 0) return chunkText(input);

  const chunks: FileChunk[] = [];
  for (const s of sections) {
    const full = `# ${s.heading}\n${s.body.join("\n")}`.trim();
    if (approxTokens(full) <= MAX_TOKENS) {
      chunks.push({ text: full, provenance: makeProv(input, { heading: s.heading }) });
    } else {
      for (const para of splitParagraphs(full, MAX_TOKENS)) {
        chunks.push({ text: para, provenance: makeProv(input, { heading: s.heading }) });
      }
    }
  }
  return chunks;
}

function chunkCode(input: ChunkFileInput): FileChunk[] {
  const lines = input.content.split("\n");
  const symbolRe =
    /^\s*(export\s+)?(async\s+)?(function|class|const|let|var|def|fn|impl|interface|type|struct)\s+([A-Za-z_$][\w$]*)/;
  type Marker = { name: string; line: number };
  const markers: Marker[] = [];
  for (let i = 0; i < lines.length; i++) {
    const m = symbolRe.exec(lines[i]);
    if (m) markers.push({ name: m[4], line: i });
  }
  if (markers.length === 0) return chunkText(input);

  const chunks: FileChunk[] = [];
  for (let i = 0; i < markers.length; i++) {
    const start = markers[i].line;
    const end = i + 1 < markers.length ? markers[i + 1].line - 1 : lines.length - 1;
    const text = lines.slice(start, end + 1).join("\n").trim();
    if (text.length === 0) continue;
    chunks.push({
      text,
      provenance: makeProv(input, { symbol_name: markers[i].name, line_span: [start + 1, end + 1] }),
    });
  }
  return chunks;
}

function chunkConfig(input: ChunkFileInput): FileChunk[] {
  const trimmed = input.content.trim();
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    try {
      const parsed = JSON.parse(trimmed) as Record<string, unknown>;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return Object.entries(parsed).map(([k, v]) => ({
          text: `${k}: ${JSON.stringify(v, null, 2)}`,
          provenance: makeProv(input, { symbol_name: k }),
        }));
      }
    } catch {
      void 0;
    }
  }
  const lines = input.content.split("\n");
  const groups: Array<{ name: string; body: string[]; line: number }> = [];
  let current: { name: string; body: string[]; line: number } | null = null;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const topKey = /^([A-Za-z_][\w-]*)\s*[:=]/.exec(line);
    if (topKey && /^[^\s]/.test(line)) {
      if (current) groups.push(current);
      current = { name: topKey[1], body: [line], line: i + 1 };
    } else if (current) {
      current.body.push(line);
    }
  }
  if (current) groups.push(current);
  if (groups.length === 0) return chunkText(input);
  return groups.map((g) => ({
    text: g.body.join("\n").trim(),
    provenance: makeProv(input, { symbol_name: g.name, line_span: [g.line, g.line + g.body.length - 1] }),
  }));
}

function splitSentences(s: string): string[] {
  return s
    .split(/(?<=[.!?])\s+(?=[A-Z])/)
    .map((x) => x.trim())
    .filter((x) => x.length > 0);
}

function splitParagraphs(content: string, maxTokens: number): string[] {
  const paragraphs = content.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
  const chunks: string[] = [];
  let cur = "";
  for (const p of paragraphs) {
    const candidate = cur ? `${cur}\n\n${p}` : p;
    if (approxTokens(candidate) > maxTokens && cur) {
      chunks.push(cur);
      cur = p;
    } else {
      cur = candidate;
    }
  }
  if (cur) chunks.push(cur);
  return chunks;
}

function chunkText(input: ChunkFileInput): FileChunk[] {
  const sentences = splitSentences(input.content);
  if (sentences.length === 0) return [];
  const chunks: string[] = [];
  let cur: string[] = [];
  let curTokens = 0;
  for (const s of sentences) {
    const t = approxTokens(s);
    if (curTokens + t > MAX_TOKENS && cur.length > 0) {
      chunks.push(cur.join(" "));
      cur = [cur[cur.length - 1], s];
      curTokens = approxTokens(cur.join(" "));
    } else {
      cur.push(s);
      curTokens += t;
    }
  }
  if (cur.length > 0) chunks.push(cur.join(" "));
  const result: FileChunk[] = [];
  for (const c of chunks) {
    if (approxTokens(c) < MIN_TOKENS && result.length > 0 && approxTokens(result[result.length - 1].text + " " + c) <= MAX_TOKENS) {
      result[result.length - 1] = {
        text: `${result[result.length - 1].text} ${c}`,
        provenance: result[result.length - 1].provenance,
      };
    } else {
      result.push({ text: c, provenance: makeProv(input) });
    }
  }
  return result;
}
