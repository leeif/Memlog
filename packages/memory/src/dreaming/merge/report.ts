import type { TagSnapshot } from "./snapshot.js";
import type { MergeRewrite, ValidatedMerge } from "./validate.js";

export interface RenderMergeReportOptions {
  snapshotsBefore: TagSnapshot[];
  validated: ValidatedMerge[];
  rewrites: MergeRewrite[];
  warnings?: string[];
}

export function renderMergeReport(options: RenderMergeReportOptions): string {
  const before = options.snapshotsBefore.length;
  const removed = options.validated.reduce((sum, merge) => sum + merge.from.length, 0);
  const after = Math.max(0, before - removed);
  const rewritesByInto = new Map(options.rewrites.map((rewrite) => [rewrite.new_into, rewrite.original_into]));

  const lines: string[] = [];
  lines.push(`Proposed: ${before} tags → ${after} tags (-${removed})`);
  lines.push("");

  options.validated.forEach((merge, index) => {
    lines.push(`${index + 1}. ${merge.into}  ←  ${merge.from.join(", ")}`);
    lines.push(`   rationale: ${merge.rationale}`);
    const original = rewritesByInto.get(merge.into);
    if (original) {
      lines.push(`   note: into was rewritten from ${original} by validator`);
    }
    lines.push("");
  });

  if (options.warnings && options.warnings.length > 0) {
    lines.push("Warnings:");
    for (const warning of options.warnings) lines.push(`- ${warning}`);
  }

  return lines.join("\n").trimEnd() + "\n";
}
