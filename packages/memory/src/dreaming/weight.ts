export interface TagWeightSource {
  ts: string;
  weight_increment: number;
}

export type TagSourceActor = "human" | "agent" | "assistant" | string;

export function calculateTagWeight(options: { now: string; sources: TagWeightSource[] }): number {
  const nowMs = Date.parse(options.now);
  return options.sources.reduce((total, source) => {
    const daysSinceSource = Math.max(0, (nowMs - Date.parse(source.ts)) / 86_400_000);
    return total + source.weight_increment * 0.5 ** (daysSinceSource / 30);
  }, 0);
}

export function calculateWeightIncrement(options: { actor: TagSourceActor; isRevision: boolean }): number {
  if (options.isRevision) return options.actor === "human" ? 2.0 : 1.5;
  return options.actor === "human" ? 1.5 : 1.0;
}

export function formatWeight(value: number): string {
  return value.toFixed(2);
}
