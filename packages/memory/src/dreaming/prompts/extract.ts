export interface ExtractPromptMemory {
  id: string;
  actor: string;
  content: string;
  ts: string;
}

export function buildExtractPrompt(options: { rawMemories: ExtractPromptMemory[] }): string {
  return [
    "You are extracting durable memory tags from raw Memory for Human records.",
    "Return JSON matching { entries: [{ memory_id, action, tag, summary }] }.",
    "Use action extract for durable information and skip for non-durable chatter.",
    "Keep each summary at 200 characters or fewer.",
    "Raw memories:",
    JSON.stringify(options.rawMemories, null, 2),
  ].join("\n");
}
