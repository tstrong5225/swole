"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { buildCoachContext } from "@/lib/coachContext";
import { db } from "@/lib/db";
import { type DataWindow } from "@/lib/dataWindow";
import { useDataWindow } from "@/lib/useDataWindow";
import {
  appendMessage,
  askCoach,
  deleteThread,
  getActiveThreadId,
  listMessages,
  listThreads,
  setActiveThreadId,
  clearPasscode,
  passcodeTooLong,
  tryPasscode,
  type CoachFailure,
} from "@/lib/coachChat";
import { COACH_MAX_MESSAGE_CHARS, type CoachMode } from "@/lib/coachProtocol";
import { parseCoachReply } from "@/lib/coachRoutine";
import { useSeeded } from "@/lib/useSeeded";
import { DataWindowPicker } from "./DataWindowPicker";
import { RoutineCard } from "./RoutineCard";
import { SafeText } from "./SafeText";
import { SeedError } from "./SeedError";

const CHIPS: { label: string; prompt: string; mode: CoachMode }[] = [
  { label: "Today's Targets", prompt: "Give me Today's Targets: for each of my main lifts, the exact weight x reps and RIR to aim for in my next session, based on my last sessions, progression vs previous, and any plateau signals in the selected data window. Keep it numbers-backed and short.", mode: "analysis" },
  { label: "Plateau & Deload Check", prompt: "Run a plateau and deload check on the selected data window: which lifts have gone 3+ sessions without progress, is fatigue building (RIR dropping, volume rising without e1RM gains), and do I need a deload? Cite the numbers and give a concrete plan.", mode: "analysis" },
  { label: "Muscle Balance & Weak Points", prompt: "Check my muscle balance and weak points in the selected data window: push vs pull, upper vs lower, under-trained muscle groups and lagging rep ranges. Quote the ratios and tell me exactly what sets to add per week.", mode: "analysis" },
  { label: "Build my comeback routine for tomorrow", prompt: "Build my comeback routine for tomorrow. I'm starting to train again: give me a sensible ramp-up plan I can start right away.", mode: "routine" },
  { label: "Analyze my recent training & PRs", prompt: "Analyze my recent training and personal records. What's going well and what should I change?", mode: "analysis" },
  { label: "Spot plateaus & volume gaps", prompt: "Spot any plateaus and volume or muscle-group gaps in my training, and tell me how to fix them.", mode: "analysis" },
  { label: "Suggest weights & RIR for my next session", prompt: "Suggest working weights and target RIR for each exercise in my next session, based on my recent history.", mode: "chat" },
];

/** Distance (px) the on-screen keyboard covers, so the composer can sit above it. */
function useKeyboardInset(): number {
  const [inset, setInset] = useState(0);
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const update = () => setInset(Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop)));
    update();
    vv.addEventListener("resize", update);
    vv.addEventListener("scroll", update);
    return () => {
      vv.removeEventListener("resize", update);
      vv.removeEventListener("scroll", update);
    };
  }, []);
  return inset > 80 ? inset : 0; // ignore browser-chrome jitter
}

export function CoachChat() {
  const seeded = useSeeded();
  const [threadId, setThreadId] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<CoachFailure | null>(null);
  const [draft, setDraft] = useState("");
  const [showChats, setShowChats] = useState(false);
  const lastMode = useRef<CoachMode>("chat");
  const bottom = useRef<HTMLDivElement>(null);
  const busy = useRef(false);
  const kb = useKeyboardInset();
  const [passcodeDraft, setPasscodeDraft] = useState("");
  const [dw, setDw] = useDataWindow();
  const dwKey = JSON.stringify(dw);
  const dwRef = useRef<DataWindow>(dw);
  useEffect(() => {
    dwRef.current = dw;
  }, [dw]);
  const threadRef = useRef<string | null>(null);
  const composer = useRef<HTMLFormElement>(null);
  const [composerH, setComposerH] = useState(72);
  useEffect(() => {
    threadRef.current = threadId;
  }, [threadId]);

  // Keep the end-of-conversation marker above the fixed composer (and the rest timer).
  useEffect(() => {
    const el = composer.current;
    if (!el) return;
    const update = () => setComposerH(Math.ceil(el.getBoundingClientRect().height));
    update();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    let live = true;
    void getActiveThreadId().then((id) => {
      if (!live) return;
      setThreadId(id);
      setReady(true);
    });
    return () => {
      live = false;
    };
  }, []);

  const messages = useLiveQuery(() => (threadId ? listMessages(threadId) : []), [threadId]);
  const threads = useLiveQuery(() => listThreads(), []);
  const summary = useLiveQuery(() => (seeded.status === "ready" ? buildCoachContext(undefined, undefined, { window: JSON.parse(dwKey) as DataWindow }) : null), [seeded.status, dwKey]);

  // Oldest finished workout: gives the "All" window its real start date (matches the context badge).
  const earliestMs = useLiveQuery(async () => {
    const ws = await db.workout.toArray();
    let min: number | null = null;
    for (const w of ws) if (w.deletedAt === null && w.endedAt !== null && (min === null || w.startedAt < min)) min = w.startedAt;
    return min;
  }, []);

  const count = messages?.length ?? 0;
  useEffect(() => {
    bottom.current?.scrollIntoView?.({ block: "end" });
  }, [count, pending, error, composerH, kb]);

  const send = useCallback(
    async (text: string | null, mode: CoachMode) => {
      if (busy.current) return;
      busy.current = true;
      setPending(true);
      setError(null);
      lastMode.current = mode;
      try {
        let tid = threadId;
        if (text !== null) {
          const r = await appendMessage(tid, "user", text);
          tid = r.threadId;
          threadRef.current = tid;
          setThreadId(tid);
        }
        if (!tid) return;
        const history = await listMessages(tid);
        // The latest user message lets the context include set-by-set detail for exercises it names.
        const lastUser = [...history].reverse().find((m) => m.role === "user")?.content;
        const ctx = await buildCoachContext(undefined, undefined, { message: lastUser, window: dwRef.current });
        const res = await askCoach(history, ctx, mode);
        // A reply for a chat that was deleted meanwhile is dropped (appendMessage returns null);
        // it never recreates the chat or steals the selection.
        if (res.ok) await appendMessage(tid, "assistant", res.reply);
        else if (threadRef.current === tid) setError(res);
      } finally {
        busy.current = false;
        setPending(false);
      }
    },
    [threadId],
  );

  function submit() {
    const t = draft.trim();
    if (!t || pending || seeded.status !== "ready") return;
    setDraft("");
    void send(t.slice(0, COACH_MAX_MESSAGE_CHARS), "chat");
  }

  async function newChat() {
    if (pending) return;
    await setActiveThreadId(null);
    setThreadId(null);
    setError(null);
    setShowChats(false);
  }

  if (seeded.status === "error") return <SeedError retry={seeded.retry} />;
  const lastIsUser = messages?.at(-1)?.role === "user";
  const empty = ready && count === 0;
  const disabled = pending || seeded.status !== "ready";
  const counts = summary?.counts;

  return (
    <div>
      <div className="flex items-center justify-between gap-2">
        <h1 className="text-2xl font-bold tracking-tight">AI Coach</h1>
        <div className="flex gap-2">
          <button type="button" onClick={() => setShowChats((v) => !v)} aria-expanded={showChats} className="h-11 rounded-xl border border-border px-3 text-sm font-medium">
            Chats
          </button>
          <button type="button" onClick={() => void newChat()} disabled={pending} className="h-11 rounded-xl bg-surface-2 px-3 text-sm font-semibold text-accent disabled:opacity-50">
            New Chat
          </button>
        </div>
      </div>

      {showChats && (
        <ul aria-label="Saved chats" className="mt-3 space-y-1 rounded-2xl border border-border bg-surface p-2">
          {(threads ?? []).length === 0 && <li className="p-2 text-sm text-muted">No saved chats yet.</li>}
          {(threads ?? []).map((t) => (
            <li key={t.id} className="flex items-center gap-1">
              <button
                type="button"
                disabled={pending}
                onClick={() => {
                  void setActiveThreadId(t.id);
                  setThreadId(t.id);
                  setError(null);
                  setShowChats(false);
                }}
                className={`min-h-11 min-w-0 flex-1 rounded-lg px-2 text-left text-sm ${t.id === threadId ? "bg-surface-2 text-accent" : ""}`}
              >
                <span className="block truncate">{t.title}</span>
                <span className="block text-xs text-muted">{new Date(t.updatedAt).toLocaleString()}</span>
              </button>
              <button
                type="button"
                aria-label={`Delete chat ${t.title}`}
                disabled={pending}
                onClick={() => {
                  void deleteThread(t.id);
                  if (t.id === threadId) setThreadId(null);
                }}
                className="h-11 w-11 text-muted"
              >
                ✕
              </button>
            </li>
          ))}
        </ul>
      )}

      <div className="mt-3 rounded-xl border border-border bg-surface p-2" data-testid="coach-window">
        <p className="mb-1 px-0.5 text-xs font-medium text-muted">Data window the Coach sees</p>
        <DataWindowPicker value={dw} onChange={setDw} earliestMs={earliestMs ?? null} testId="coach-window-picker" />
      </div>

      <details className="mt-3 rounded-xl border border-border bg-surface text-sm">
        <summary className="flex min-h-11 cursor-pointer items-center px-3 text-muted" data-testid="coach-data-badge">
          {counts
            ? `Data shared with Coach: ${counts.workouts} ${counts.workouts === 1 ? "workout" : "workouts"} · ${counts.exercisesLogged} ${counts.exercisesLogged === 1 ? "exercise" : "exercises"} · ${counts.templates} ${counts.templates === 1 ? "template" : "templates"}${summary?.dataWindow ? ` · ${summary.dataWindow.startDate} to ${summary.dataWindow.endDate}` : ""}`
            : "Data shared with Coach"}
        </summary>
        <div className="space-y-1 px-3 pb-3 text-muted">
          <p>When you send a message, Swole sends a compact summary to the AI provider configured on the server:</p>
          <ul className="list-disc pl-5">
            <li>
              only workouts inside your selected data window ({summary?.dataWindow?.label ?? "loading…"}): up to {Math.min(summary?.recentWorkouts.length ?? 0, 25)} recent finished workouts (sets, weights, reps, RIR, supersets)
            </li>
            <li>personal records, weekly volume, muscle and push/pull balance, rep-range bests, warm-up comparison, plateau/deload signals</li>
            <li>your bodyweight entries in that window (if you logged any)</li>
            <li>saved templates and {summary?.availableExercises.names.length ?? 0} exercise names</li>
            <li>weights in {summary?.unit ?? "lbs"} (your Settings unit)</li>
          </ul>
          <p>Nothing is sent until you send a message. Chats are stored only on this device.</p>
        </div>
      </details>

      <div className={empty ? "mt-4 grid gap-2" : "-mx-4 mt-3 flex gap-2 overflow-x-auto px-4 pb-1"} aria-label="Quick prompts" role="group">
        {CHIPS.map((c) => (
          <button
            key={c.label}
            type="button"
            disabled={disabled}
            onClick={() => void send(c.prompt, c.mode)}
            className={`rounded-xl border border-border bg-surface text-left text-sm font-medium disabled:opacity-50 ${empty ? "min-h-12 px-4 py-3" : "min-h-11 shrink-0 whitespace-nowrap px-3"}`}
          >
            {c.label}
          </button>
        ))}
      </div>

      {empty && (
        <p className="mt-4 text-sm text-muted">
          Ask about your training, or have the coach build a routine you can save as a template and start in one tap.
        </p>
      )}

      <ol className="mt-4 space-y-3" aria-label="Conversation" aria-live="polite">
        {(messages ?? []).map((m) => (
          <li key={m.id} data-role={m.role} className={m.role === "user" ? "ml-10 rounded-2xl rounded-br-md bg-accent px-3 py-2 text-accent-fg" : "mr-4 rounded-2xl rounded-bl-md border border-border bg-surface px-3 py-2"}>
            {m.role === "user" ? (
              <p className="whitespace-pre-wrap break-words text-[15px]">{m.content}</p>
            ) : (
              parseCoachReply(m.content).map((seg, i) =>
                seg.type === "text" ? (
                  <SafeText key={i} text={seg.text} />
                ) : seg.type === "routine" ? (
                  <RoutineCard key={i} routine={seg.routine} sourceKey={`coach:${m.id}:${seg.blockIndex}`} />
                ) : (
                  <p key={i} className="mt-2 text-xs text-muted">
                    The coach included a routine, but it couldn&apos;t be read ({seg.reason}), so it can&apos;t be saved. Try asking again.
                  </p>
                ),
              )
            )}
          </li>
        ))}
        {pending && (
          <li role="status" className="mr-4 rounded-2xl border border-border bg-surface px-3 py-2 text-sm text-muted">
            Coach is thinking…
          </li>
        )}
      </ol>

      {error && (
        <div role="alert" data-testid="coach-error" data-kind={error.kind} className="mt-3 rounded-2xl border border-border bg-surface p-3 text-sm">
          <p className={error.kind === "not_configured" ? "text-amber-300" : "text-red-400"}>{error.message}</p>
          {error.kind === "passcode" && (
            <form
              className="mt-2 flex gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                const v = passcodeDraft.trim();
                if (!v || passcodeTooLong(v)) return;
                tryPasscode(v);
                setPasscodeDraft("");
                void send(null, lastMode.current);
              }}
            >
              <input
                type="password"
                aria-label="Coach passcode"
                autoComplete="off"
                value={passcodeDraft}
                onChange={(e) => setPasscodeDraft(e.target.value)}
                aria-invalid={passcodeTooLong(passcodeDraft)}
                className="h-11 min-w-0 flex-1 rounded-xl border border-border bg-surface px-3 text-base"
              />
              <button type="submit" disabled={pending || !passcodeDraft.trim() || passcodeTooLong(passcodeDraft)} className="h-11 rounded-xl bg-accent px-4 font-semibold text-accent-fg disabled:opacity-50">
                Unlock
              </button>
            </form>
          )}
          {error.kind === "passcode" && (
            <button type="button" onClick={() => { clearPasscode(); setError(null); }} className="mt-2 h-11 rounded-xl bg-surface-2 px-4 text-sm font-semibold">
              Clear saved passcode
            </button>
          )}
          {error.kind !== "not_configured" && error.kind !== "passcode" && lastIsUser && (
            <button type="button" onClick={() => void send(null, lastMode.current)} disabled={pending} className="mt-2 h-11 rounded-xl bg-surface-2 px-4 font-semibold">
              Retry
            </button>
          )}
        </div>
      )}
      {/* Marker sits just above the composer + rest timer; the spacer lets the page scroll that far. */}
      <div ref={bottom} aria-hidden style={{ scrollMarginBottom: `calc(${composerH}px + var(--rest-h, 0px) + ${kb > 0 ? `${kb}px` : "var(--tabbar-h) + env(safe-area-inset-bottom)"} + 0.5rem)` }} />
      <div aria-hidden data-testid="coach-spacer" style={{ height: `calc(${composerH}px + var(--rest-h, 0px) + ${kb}px)` }} />

      <form
        ref={composer}
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
        style={{ bottom: kb > 0 ? kb : "calc(var(--tabbar-h) + env(safe-area-inset-bottom) + var(--rest-h, 0px))" }}
        className="fixed inset-x-0 z-[55] border-t border-border bg-bg pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)]"
      >
        <div className="mx-auto flex max-w-2xl items-end gap-2 px-4 py-2">
          <textarea
            aria-label="Message the coach"
            placeholder="Ask your coach…"
            rows={1}
            value={draft}
            maxLength={COACH_MAX_MESSAGE_CHARS}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && window.matchMedia?.("(pointer: fine)").matches) {
                e.preventDefault();
                submit();
              }
            }}
            className="max-h-32 min-h-12 flex-1 resize-none rounded-xl border border-border bg-surface px-3 py-3 text-base"
          />
          <button type="submit" disabled={disabled || !draft.trim()} className="h-12 rounded-xl bg-accent px-4 font-semibold text-accent-fg disabled:opacity-40">
            Send
          </button>
        </div>
      </form>
    </div>
  );
}
