import { COACH_NOT_CONFIGURED } from "@/lib/coachProtocol";
import {
  buildDataTurns,
  BODY_READ_TIMEOUT_MS,
  BodyTimeoutError,
  buildSystemPrompt,
  callProvider,
  MAX_BODY_BYTES,
  normalizeTurns,
  pickProvider,
  ProviderError,
  readBodyLimited,
  validateRequest,
} from "@/lib/coachServer";
import { clientIp, coachGuard, decodePasscodeHeader, PASSCODE_HEADER } from "@/lib/coachGuard";

// Server-only. API keys are read from process.env at request time and never leave this file's
// call chain: they are not in responses, errors or logs.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const json = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

/** Browsers always send Origin on cross-origin POSTs; reject ones that don't match this host. */
function sameOrigin(req: Request): boolean {
  const origin = req.headers.get("origin");
  if (!origin) return true; // non-browser clients / same-origin GET-like requests
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
  try {
    return !!host && new URL(origin).host === host;
  } catch {
    return false;
  }
}

export async function POST(req: Request): Promise<Response> {
  let release: (() => void) | null = null;
  try {
    if (!sameOrigin(req)) return json({ error: "Cross-origin requests are not allowed." }, 403);

    // Abuse protection first: nothing below (body parsing, provider calls) runs for rejected callers.
    const gate = coachGuard.check(clientIp(req), process.env.SWOLE_COACH_PASSCODE?.trim() || undefined, decodePasscodeHeader(req.headers.get(PASSCODE_HEADER)));
    if (!gate.ok) {
      const res = Response.json({ error: gate.error, code: gate.code }, { status: gate.status, headers: { "Cache-Control": "no-store" } });
      if (gate.retryAfterSec) res.headers.set("Retry-After", String(gate.retryAfterSec));
      return res;
    }
    const provider = pickProvider(process.env);
    if (!provider) return json({ error: COACH_NOT_CONFIGURED, code: "not_configured" }, 503);

    const declared = Number(req.headers.get("content-length"));
    if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) return json({ error: "Request is too large." }, 413);
    let text: string | null;
    try {
      text = await readBodyLimited(req, MAX_BODY_BYTES, BODY_READ_TIMEOUT_MS);
    } catch (e) {
      if (e instanceof BodyTimeoutError) return json({ error: "The request body took too long to arrive." }, 408);
      throw e;
    }
    if (text === null) return json({ error: "Request is too large." }, 413);

    let raw: unknown;
    try {
      raw = JSON.parse(text);
    } catch {
      return json({ error: "Request body must be valid JSON." }, 400);
    }
    const v = validateRequest(raw);
    if (!v.ok) return json({ error: v.error }, v.status);

    // Provider slot only now: a stalled upload above never occupied one.
    release = coachGuard.acquire();
    if (!release) {
      const busy = coachGuard.busyDecision();
      if (!busy.ok) {
        const res = Response.json({ error: busy.error, code: busy.code }, { status: busy.status, headers: { "Cache-Control": "no-store" } });
        res.headers.set("Retry-After", String(busy.retryAfterSec ?? 5));
        return res;
      }
    }

    const system = buildSystemPrompt(v.body.mode);
    const turns = [...buildDataTurns(v.body.workoutContext), ...normalizeTurns(v.body.messages)];
    const reply = await callProvider(provider, system, turns);
    return json({ reply, provider: provider.id, model: provider.model });
  } catch (e) {
    if (e instanceof ProviderError) return json({ error: e.publicMessage }, e.status);
    console.error("[coach] unexpected error");
    return json({ error: "AI Coach failed unexpectedly. Please try again." }, 500);
  } finally {
    release?.();
  }
}
