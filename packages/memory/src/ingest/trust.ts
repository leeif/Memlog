export type TrustSourceType = "conversation" | "file" | "assistant_generated";
export type TrustSpeaker = "user" | "assistant" | "system";
export type TrustMode = "explicit" | "preference" | "suggestion" | "speculation";

export interface ScoreTrustInput {
  source_type: TrustSourceType;
  speaker?: TrustSpeaker;
  confirmed?: boolean;
  mode?: TrustMode;
}

export function scoreTrust(input: ScoreTrustInput): number {
  const { source_type, speaker, confirmed, mode } = input;

  if (source_type === "file") return 0.85;

  if (source_type === "conversation" && speaker === "user") {
    if (mode === "explicit") return 0.95;
    if (mode === "preference") return 0.8;
    return 0.95;
  }

  if (source_type === "conversation" && speaker === "assistant") {
    if (confirmed === true) return 0.9;
    if (mode === "speculation") return 0.4;
    return 0.6;
  }

  if (source_type === "assistant_generated" && confirmed === true) return 0.9;

  return 0.5;
}
