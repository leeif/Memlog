export function buildNormalizePrompt(options: { rawTags: string[]; existingCanonicalTags: string[] }): string {
  return [
    "Normalize raw memory tags into stable canonical tags.",
    "Return JSON matching { mappings: [{ raw_tag, canonical_tag }] }.",
    "Map every raw tag exactly once. Prefer an existing canonical tag when it means the same thing.",
    "Raw tags:",
    JSON.stringify(options.rawTags, null, 2),
    "Existing canonical tags:",
    JSON.stringify(options.existingCanonicalTags, null, 2),
  ].join("\n");
}
