import { db, newRow, softDelete, type SwoleDB } from "./db";
import {
  COACH_MAX_BODY_BYTES,
  COACH_MAX_MESSAGE_CHARS,
  COACH_MAX_MESSAGES,
  COACH_NOT_CONFIGURED,
  type CoachMode,
  type CoachResponseBody,
} from "./coachProtocol";
import { fitContext, type CoachContext } from "./coachContext";
import type { CoachMessage, CoachThread } from "./types";

const ACTIVE_KEY = "coachActiveThread";
const alive = <T extends { deletedAt: number | null }>(r: T) => r.deletedAt === null;

// ---- persistence --------------------------------------------------------------------

export async function listThreads(d: SwoleDB = db): Promise<CoachThread[]> {
  return (await d.coachThread.filter(alive).toArray()).sort((a, b) => b.updatedAt - a.updatedAt);
}
export async function listMessages(threadId: string, d: SwoleDB = db): Promise<CoachMessage[]> {
  return (await d.coachMessage.where("threadId").equals(threadId).filter(alive).toArray()).sort(
    (a, b) => a.order - b.order || a.createdAt - b.createdAt,
  );
}
export async function getActiveThreadId(d: SwoleDB = db): Promise<string | null> {
  const v = (await d.meta.get(ACTIVE_KEY))?.value;
  if (typeof v !== "string" || !v) return null;
  const t = await d.coachThread.get(v);
  return t && alive(t) ? v : null;
}
export const setActiveThreadId = (id: string | null, d: SwoleDB = db) =>
  d.meta.put({ key: ACTIVE_KEY, value: id ?? "" });

export const threadTitle = (text: string) => {
  const t = text.trim().replace(/\s+/g, " ");
  return t.length > 60 ? `${t.slice(0, 57)}...` : t || "New chat";
};

/**
 * Append a message in one transaction.
 * - user: creates the thread when `threadId` is null (or the thread is gone) and makes it active.
 * - assistant: only ever appends to a thread that still exists; it never creates a thread or moves
 *   the active selection. A reply that arrives after its chat was deleted is discarded (returns
 *   null), so a late response can't resurrect a deleted conversation or hijack the view.
 */
export async function appendMessage(
  threadId: string | null,
  role: "user",
  content: string,
  d?: SwoleDB,
  now?: number,
): Promise<{ threadId: string; message: CoachMessage }>;
export async function appendMessage(
  threadId: string | null,
  role: "user" | "assistant",
  content: string,
  d?: SwoleDB,
  now?: number,
): Promise<{ threadId: string; message: CoachMessage } | null>;
export async function appendMessage(
  threadId: string | null,
  role: "user" | "assistant",
  content: string,
  d: SwoleDB = db,
  now = Date.now(),
): Promise<{ threadId: string; message: CoachMessage } | null> {
  return d.transaction("rw", d.coachThread, d.coachMessage, d.meta, async () => {
    let id = threadId;
    const existing = id ? await d.coachThread.get(id) : undefined;
    const isAlive = !!existing && alive(existing);
    if (role === "assistant" && !isAlive) return null;
    if (!isAlive) {
      const t = newRow({ title: threadTitle(content) }, now) as CoachThread;
      await d.coachThread.add(t);
      id = t.id;
    } else {
      await d.coachThread.update(existing!.id, { updatedAt: now });
    }
    const last = await d.coachMessage.where("threadId").equals(id!).filter(alive).toArray();
    const order = last.reduce((m, x) => Math.max(m, x.order), -1) + 1;
    const message = newRow({ threadId: id!, order, role, content }, now) as CoachMessage;
    await d.coachMessage.add(message);
    if (role === "user") await setActiveThreadId(id, d);
    return { threadId: id!, message };
  });
}

/** Soft-delete a thread and its messages. */
export async function deleteThread(id: string, d: SwoleDB = db, now = Date.now()): Promise<void> {
  await d.transaction("rw", d.coachThread, d.coachMessage, d.meta, async () => {
    const msgs = await d.coachMessage.where("threadId").equals(id).toArray();
    for (const m of msgs) if (alive(m)) await softDelete(d.coachMessage, m.id, now);
    await softDelete(d.coachThread, id, now);
    if ((await d.meta.get(ACTIVE_KEY))?.value === id) await setActiveThreadId(null, d);
  });
}

// ---- request ------------------------------------------------------------------------

export type CoachFailure = {
  kind: "not_configured" | "offline" | "rate_limited" | "passcode" | "error";
  message: string;
};

const enc = new TextEncoder();
export const utf8Bytes = (v: unknown): number => enc.encode(typeof v === "string" ? v : JSON.stringify(v)).length;
/** Room for the JSON keys, mode and punctuation around messages + context. */
const ENVELOPE_BYTES = 1_000;

type Turn = { role: "user" | "assistant"; content: string };

/**
 * Newest messages that fit the server's limits: count, per-message length and, when `maxBytes` is
 * given, the UTF-8 size of the serialized messages. Oldest complete turns are dropped first and the
 * result always starts on a user turn. The final (newest) message is always kept.
 */
export function trimHistory(msgs: Turn[], maxBytes: number = Infinity): Turn[] {
  let recent: Turn[] = msgs.slice(-COACH_MAX_MESSAGES).map((m) => ({
    role: m.role,
    content: m.content.length > COACH_MAX_MESSAGE_CHARS ? m.content.slice(0, COACH_MAX_MESSAGE_CHARS) : m.content,
  }));
  const startOnUser = () => {
    while (recent.length > 1 && recent[0].role !== "user") recent.shift();
    if (recent.length === 1 && recent[0].role !== "user") recent = [];
  };
  startOnUser();
  while (recent.length > 1 && utf8Bytes(recent) > maxBytes) {
    recent.shift();
    startOnUser();
  }
  return recent;
}

export const PASSCODE_STORAGE_KEY = "swole.coachPasscode";
/** In-memory copy so unlocking works even when localStorage writes fail (private mode, quota). */
let memoryPasscode = "";
/** A passcode the user just typed; it is only persisted once the server accepts it. */
let candidatePasscode = "";

/** The Coach passcode lives only in this browser's localStorage/memory; it is never part of the bundle. */
export function getStoredPasscode(): string {
  if (memoryPasscode) return memoryPasscode;
  try {
    return localStorage.getItem(PASSCODE_STORAGE_KEY) ?? "";
  } catch {
    return "";
  }
}
export function storePasscode(v: string): void {
  memoryPasscode = v;
  try {
    if (v) localStorage.setItem(PASSCODE_STORAGE_KEY, v);
    else localStorage.removeItem(PASSCODE_STORAGE_KEY);
  } catch {
    /* private mode: kept in memory for this session only */
  }
}
/** Use `v` for the next request(s) without saving it; saved on the first accepted reply. */
export function tryPasscode(v: string): void {
  candidatePasscode = v;
}
/** Forget the saved passcode and any pending candidate (the "change passcode" action). */
export function clearPasscode(): void {
  candidatePasscode = "";
  storePasscode("");
}
/**
 * Header values must be ISO-8859-1; percent-encoding keeps any passcode (emoji, accents) a safe
 * ASCII header value. The server decodes it. Plain ASCII without "%" is unchanged.
 */
export const encodePasscodeHeader = (v: string): string => encodeURIComponent(v);
/** Longest encoded passcode header we will send; anything bigger risks a 431 from the host. */
export const MAX_PASSCODE_HEADER = 512;
export const passcodeTooLong = (v: string): boolean => encodePasscodeHeader(v).length > MAX_PASSCODE_HEADER;
const PASSCODE_TOO_LONG_MESSAGE = "That passcode is too long. Enter a shorter one.";

/** Build the exact request body, guaranteed to be within the server's byte limit (or null). */
export function buildRequestBody(history: Turn[], context: CoachContext, mode: CoachMode): string | null {
  let ctx = fitContext(context);
  for (let attempt = 0; attempt < 6; attempt++) {
    const budget = COACH_MAX_BODY_BYTES - utf8Bytes(ctx) - ENVELOPE_BYTES;
    const body = JSON.stringify({ messages: trimHistory(history, budget), workoutContext: ctx, mode });
    if (utf8Bytes(body) <= COACH_MAX_BODY_BYTES) return body;
    ctx = fitContext(ctx, Math.floor(utf8Bytes(ctx) * 0.6));
  }
  return null;
}

export async function askCoach(
  history: Turn[],
  context: CoachContext,
  mode: CoachMode,
  fetchImpl: typeof fetch = fetch,
): Promise<{ ok: true; reply: string } | ({ ok: false } & CoachFailure)> {
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return { ok: false, kind: "offline", message: "You're offline. The AI Coach needs an internet connection; your chat is saved and you can retry when you're back online." };
  }
  const body = buildRequestBody(history, context, mode);
  if (body === null) return { ok: false, kind: "error", message: "This conversation is too large to send. Start a new chat and try again." };
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 70_000);
  try {
    const headers: Record<string, string> = { "content-type": "application/json" };
    const passcode = candidatePasscode || getStoredPasscode();
    if (passcode && passcodeTooLong(passcode)) {
      // Never send it: an oversized header is rejected by the host (431) before the app sees it.
      if (candidatePasscode) candidatePasscode = "";
      else storePasscode("");
      return { ok: false, kind: "passcode", message: PASSCODE_TOO_LONG_MESSAGE };
    }
    if (passcode) headers["x-swole-passcode"] = encodePasscodeHeader(passcode);
    const res = await fetchImpl("/api/coach", { method: "POST", headers, body, signal: ctl.signal });
    let data: Partial<CoachResponseBody> & { error?: string; code?: string } = {};
    try {
      data = await res.json();
    } catch {
      /* non-JSON error page */
    }
    if (res.status === 503 && (data.code === "not_configured" || data.error === COACH_NOT_CONFIGURED)) {
      return {
        ok: false,
        kind: "not_configured",
        message:
          "The AI Coach isn't set up yet. An API key (OpenAI, Anthropic or Gemini) needs to be added to the server's environment, then redeploy. Everything else in Swole keeps working.",
      };
    }
    if (res.status === 401 && data.code === "passcode_required") {
      candidatePasscode = ""; // a rejected guess is never kept
      return { ok: false, kind: "passcode", message: typeof data.error === "string" ? data.error : "This AI Coach needs a passcode." };
    }
    if (res.status === 431 && passcode) {
      // The host refused our headers; drop the passcode so the user can enter a different one.
      if (candidatePasscode) candidatePasscode = "";
      else storePasscode("");
      return { ok: false, kind: "passcode", message: PASSCODE_TOO_LONG_MESSAGE };
    }
    if (!res.ok || typeof data.reply !== "string") {
      return {
        ok: false,
        kind: res.status === 429 ? "rate_limited" : "error",
        message: typeof data.error === "string" ? data.error : "The AI Coach couldn't answer right now. Please try again.",
      };
    }
    if (candidatePasscode && candidatePasscode === passcode) {
      storePasscode(candidatePasscode); // accepted (or not required): now it is safe to persist
      candidatePasscode = "";
    }
    return { ok: true, reply: data.reply };
  } catch (e) {
    if (e instanceof Error && e.name === "AbortError") return { ok: false, kind: "error", message: "The AI Coach took too long to respond. Please try again." };
    return { ok: false, kind: "offline", message: "Couldn't reach the AI Coach. Check your connection and try again." };
  } finally {
    clearTimeout(timer);
  }
}
