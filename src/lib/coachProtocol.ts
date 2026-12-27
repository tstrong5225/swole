/** Shared (client + server) limits for the AI Coach. Keep this file free of imports. */
export const COACH_MAX_MESSAGES = 30;
export const COACH_MAX_MESSAGE_CHARS = 8_000;
/** Max JSON size of the workoutContext object. */
export const COACH_MAX_CONTEXT_CHARS = 60_000;
/** Max request body (bytes): context + messages + slack. */
export const COACH_MAX_BODY_BYTES = 200_000;
export const COACH_MODES = ["chat", "routine", "analysis"] as const;
export type CoachMode = (typeof COACH_MODES)[number];
export const COACH_NOT_CONFIGURED = "AI Coach API key is not configured yet";

export interface CoachChatMessage {
  role: "user" | "assistant";
  content: string;
}
export interface CoachRequestBody {
  messages: CoachChatMessage[];
  workoutContext: Record<string, unknown>;
  mode: CoachMode;
}
export interface CoachResponseBody {
  reply: string;
  provider: string;
  model: string;
}
