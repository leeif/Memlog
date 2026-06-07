import type { Fragment } from "@memlog/core";

export interface WeightScoreInputs {
  readonly sourceType: Fragment["source_type"];
  readonly speaker: "user" | "assistant" | null;
  readonly createdAt: string;
  readonly lastAccessedAt: string | null;
  readonly accessedCount: number;
  readonly status: Fragment["status"];
}

const FRESHNESS_HALF_LIFE_DAYS = 30;
const RECENCY_HALF_LIFE_DAYS = 7;
const USAGE_SATURATION = 50;
const USAGE_DENOM = Math.log1p(USAGE_SATURATION);

function baseFromSource(sourceType: Fragment["source_type"], speaker: WeightScoreInputs["speaker"]): number {
  if (sourceType === "file") return 0.7;
  if (speaker === "user") return 1.0;
  if (speaker === "assistant") return 0.5;
  return 0.3;
}

function statusPenalty(status: Fragment["status"]): number {
  switch (status) {
    case "active": return 1.0;
    case "conflicted": return 0.7;
    case "superseded": return 0.1;
    case "duplicate": return 0.1;
  }
}

function halfLifeDecay(ageDays: number, halfLifeDays: number): number {
  if (ageDays <= 0) return 1;
  return Math.pow(0.5, ageDays / halfLifeDays);
}

export function weightScore(inputs: WeightScoreInputs, now: Date): number {
  const base = baseFromSource(inputs.sourceType, inputs.speaker);
  const nowMs = now.getTime();
  const createdMs = new Date(inputs.createdAt).getTime();
  const ageDays = Math.max(0, (nowMs - createdMs) / 86_400_000);
  const freshness = halfLifeDecay(ageDays, FRESHNESS_HALF_LIFE_DAYS);
  const usage = Math.min(1, Math.log1p(Math.max(0, inputs.accessedCount)) / USAGE_DENOM);
  const recency = inputs.lastAccessedAt == null
    ? 0
    : halfLifeDecay(Math.max(0, (nowMs - new Date(inputs.lastAccessedAt).getTime()) / 86_400_000), RECENCY_HALF_LIFE_DAYS);
  const penalty = statusPenalty(inputs.status);
  const raw = base * (0.4 * freshness + 0.3 * recency + 0.3 * usage) * penalty;
  return Math.max(0, Math.min(1, raw));
}
