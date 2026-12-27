import { COACH_NOT_CONFIGURED } from "@/lib/coachProtocol";
import {
  buildSystemPrompt,
  callProvider,
  MAX_BODY_BYTES,
  normalizeTurns,
  pickProvider,
  ProviderError,
  validateRequest,
} from "@/lib/coachServer";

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
  try {
    if (!sameOrigin(req)) return json({ error: "Cross-origin requests are not allowed." }, 403);
    const provider = pickProvider(process.env);
    if (!provider) return json({ error: COACH_NOT_CONFIGURED, code: "not_configured" }, 503);

    const declared = Number(req.headers.get("content-length"));
    if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) return json({ error: "Request is too large." }, 413);
    const text = await req.text();
    if (new TextEncoder().encode(text).length > MAX_BODY_BYTES) return json({ error: "Request is too large." }, 413);

    let raw: unknown;
    try {
      raw = JSON.parse(text);
    } catch {
      return json({ error: "Request body must be valid JSON." }, 400);
    }
    const v = validateRequest(raw);
    if (!v.ok) return json({ error: v.error }, v.status);

    const system = buildSystemPrompt(v.body.workoutContext, v.body.mode);
    const reply = await callProvider(provider, system, normalizeTurns(v.body.messages));
    return json({ reply, provider: provider.id, model: provider.model });
  } catch (e) {
    if (e instanceof ProviderError) return json({ error: e.publicMessage }, e.status);
    console.error("[coach] unexpected error");
    return json({ error: "AI Coach failed unexpectedly. Please try again." }, 500);
  }
}
