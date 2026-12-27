import { db, newRow, softDelete, type SwoleDB } from "./db";
import {
  COACH_MAX_MESSAGE_CHARS,
  COACH_MAX_MESSAGES,
  COACH_NOT_CONFIGURED,
  type CoachMode,
  type CoachResponseBody,
} from "./coachProtocol";
import type { CoachContext } from "./coachContext";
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

/** Append a message, creating the thread when `threadId` is null. One transaction. */
export async function appendMessage(
  threadId: string | null,
  role: "user" | "assistant",
  content: string,
  d: SwoleDB = db,
  now = Date.now(),
): Promise<{ threadId: string; message: CoachMessage }> {
  return d.transaction("rw", d.coachThread, d.coachMessage, d.meta, async () => {
    let id = threadId;
    const existing = id ? await d.coachThread.get(id) : undefined;
    if (!existing || !alive(existing)) {
      const t = newRow({ title: threadTitle(content) }, now) as CoachThread;
      await d.coachThread.add(t);
      id = t.id;
    } else {
      await d.coachThread.update(existing.id, { updatedAt: now });
    }
    const last = await d.coachMessage.where("threadId").equals(id!).filter(alive).toArray();
    const order = last.reduce((m, x) => Math.max(m, x.order), -1) + 1;
    const message = newRow({ threadId: id!, order, role, content }, now) as CoachMessage;
    await d.coachMessage.add(message);
    await setActiveThreadId(id, d);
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

export type CoachFailure = { kind: "not_configured" | "offline" | "rate_limited" | "error"; message: string };

/** Newest messages that fit the server's limits (count + per-message length). */
export function trimHistory(msgs: { role: "user" | "assistant"; content: string }[]) {
  const recent = msgs.slice(-COACH_MAX_MESSAGES).map((m) => ({
    role: m.role,
    content: m.content.length > COACH_MAX_MESSAGE_CHARS ? m.content.slice(0, COACH_MAX_MESSAGE_CHARS) : m.content,
  }));
  while (recent.length && recent[0].role !== "user") recent.shift();
  return recent;
}

export async function askCoach(
  history: { role: "user" | "assistant"; content: string }[],
  context: CoachContext,
  mode: CoachMode,
  fetchImpl: typeof fetch = fetch,
): Promise<{ ok: true; reply: string } | ({ ok: false } & CoachFailure)> {
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return { ok: false, kind: "offline", message: "You're offline. The AI Coach needs an internet connection; your chat is saved and you can retry when you're back online." };
  }
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 70_000);
  try {
    const res = await fetchImpl("/api/coach", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ messages: trimHistory(history), workoutContext: context, mode }),
      signal: ctl.signal,
    });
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
    if (!res.ok || typeof data.reply !== "string") {
      return {
        ok: false,
        kind: res.status === 429 ? "rate_limited" : "error",
        message: typeof data.error === "string" ? data.error : "The AI Coach couldn't answer right now. Please try again.",
      };
    }
    return { ok: true, reply: data.reply };
  } catch (e) {
    if (e instanceof Error && e.name === "AbortError") return { ok: false, kind: "error", message: "The AI Coach took too long to respond. Please try again." };
    return { ok: false, kind: "offline", message: "Couldn't reach the AI Coach. Check your connection and try again." };
  } finally {
    clearTimeout(timer);
  }
}
