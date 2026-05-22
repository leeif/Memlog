export interface DetectUpdatePromptSource {
  source_id: string;
  canonical_tag: string;
  summary: string;
}

export function buildDetectUpdatePrompt(options: { canonicalTags: string[]; candidateSources: DetectUpdatePromptSource[] }): string {
  return [
    "Detect whether new memory revises an existing source for a canonical tag.",
    "Return JSON matching { updates: [{ canonical_tag, revised_source_id, summary }] }.",
    "Only use revised_source_id values from the candidate sources list.",
    "Canonical tags:",
    JSON.stringify(options.canonicalTags, null, 2),
    "Candidate sources:",
    JSON.stringify(options.candidateSources, null, 2),
  ].join("\n");
}
