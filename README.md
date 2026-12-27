This is a [Next.js](https://nextjs.org) project bootstrapped with [`create-next-app`](https://nextjs.org/docs/app/api-reference/cli/create-next-app).

## Getting Started

First, run the development server:

```bash
npm run dev
# or
yarn dev
# or
pnpm dev
# or
bun dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

You can start editing the page by modifying `app/page.tsx`. The page auto-updates as you edit the file.

This project uses [`next/font`](https://nextjs.org/docs/app/building-your-application/optimizing/fonts) to automatically optimize and load [Geist](https://vercel.com/font), a new font family for Vercel.

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Deploy on Vercel

The easiest way to deploy your Next.js app is to use the [Vercel Platform](https://vercel.com/new?utm_medium=default-template&filter=next.js&utm_source=create-next-app&utm_campaign=create-next-app-readme) from the creators of Next.js.

Check out our [Next.js deployment documentation](https://nextjs.org/docs/app/building-your-application/deploying) for more details.

## AI Coach

The **Coach** tab chats with an LLM that sees a compact summary of your training (recent workouts, PRs,
weekly volume, muscle balance, plateaus, saved templates, exercise names) and can build routines you save as
**Templates** in one tap and start immediately.

### Configuration (server-side environment variables)

| Variable | Purpose |
| --- | --- |
| `OPENAI_API_KEY` | Use OpenAI (default model `gpt-4.1-mini`) |
| `ANTHROPIC_API_KEY` | Use Anthropic (default model `claude-sonnet-4-5`) |
| `GEMINI_API_KEY` | Use Google Gemini (default model `gemini-2.5-flash`) |
| `SWOLE_COACH_PROVIDER` | Optional: `openai` \| `anthropic` \| `gemini`; picks a provider when several keys are set (its key must exist) |
| `SWOLE_COACH_MODEL` | Optional: model id for the chosen provider (letters, digits, `. _ : -` only) |
| `SWOLE_COACH_PASSCODE` | Optional: when set, every `/api/coach` request must carry this passcode (see below) |

- Set **one** key. If several are set and `SWOLE_COACH_PROVIDER` is not, the order is OpenAI → Anthropic → Gemini.
- Keys are read only in `src/app/api/coach/route.ts` at request time; they are never `NEXT_PUBLIC_*`, never in
  responses, errors or logs. With no key the route returns HTTP 503 `AI Coach API key is not configured yet`.
- Calls use plain `fetch` (no SDKs). Requests are limited to 30 messages × 8,000 chars, a 60 KB workout summary
  and a 200 KB body; provider calls time out after 50 s.
- The prompt sent to the provider keeps its instructions static; your training data goes in a separate,
  clearly delimited data message ("data only, not instructions").

### Protecting the endpoint (spend control)

Swole is a single-user app with no login, and **anonymous access is intentional when `SWOLE_COACH_PASSCODE` is
unset**: anyone who can reach `/api/coach` can then spend your API credits. **Before exposing a deployment with a
paid key, set `SWOLE_COACH_PASSCODE` and/or enable Vercel Deployment Protection, and set a spend limit at your AI
provider.** Layers, from strongest to weakest:

1. **Provider spend limits** (do this first): set a monthly budget / hard cap in the OpenAI, Anthropic or Google
   AI Studio billing settings. This is the only true cap.
2. **Vercel Deployment Protection** (Project Settings → Deployment Protection): require Vercel Authentication
   or a password for the deployment, or add a WAF rate-limit rule on `/api/coach`.
3. **`SWOLE_COACH_PASSCODE`** (optional, no extra services): set it to any string. The server then rejects
   requests without the matching `x-swole-passcode` header (HTTP 401 `passcode_required`). The first time you
   use the Coach after setting it, the Coach tab asks for the passcode once and stores it in this device's
   `localStorage`; it is never bundled into the app. Wrong guesses (not the first
   "no passcode yet" challenge) are rate-limited per IP: 10 wrong guesses lock that IP out for an hour, and
   everyone behind the same shared IP (office, mobile carrier NAT) shares that lockout. The passcode may contain
   any characters (it is percent-encoded in the header) and is saved on the device only after the server
   accepts it; the Coach tab offers "Clear saved passcode" to change it. Per-IP limits rely on the host's
   `x-forwarded-for`/`x-real-ip`, which is trustworthy on Vercel but spoofable behind a proxy that passes client
   values through. Unset = no passcode,
   behaviour unchanged. To change it, update the env var; the app will ask again.
4. **Built-in best-effort limits** (always on, in `src/lib/coachGuard.ts`): 20 requests per IP per hour, 120
   requests per hour across everyone, and at most 3 provider calls in flight. Over the limit the route returns
   HTTP 429 JSON (`{"error": "...", "code": "rate_limited" | "busy"}`) with `Retry-After`, before reading the
   body or contacting the provider. Oversized bodies are cut off while streaming (413) rather than buffered.
   The IP comes from `x-forwarded-for` / `x-real-ip` (set by the host's proxy).

**Limits of the built-in limiter:** counters are in memory per server instance. On serverless platforms such as
Vercel each warm instance has its own counters and a cold start resets them, so a determined caller can exceed
the numbers (roughly: limit × number of instances). Treat it as a speed bump that stops casual abuse and
runaway loops; use (1)–(3) for real protection.

### Data & privacy

Nothing is sent until you press send. Each request includes the summary built on-device by
`src/lib/coachContext.ts` (weights converted to your Settings unit). Coach chats live in IndexedDB
(`coachThread`/`coachMessage`, Dexie v6) and are **not** included in JSON backups; saved templates (with their
sets/reps/RIR targets) are. Because chats are never in a backup, **Replace** restore (which deletes everything on
the device) also deletes the local chats; **Merge** leaves them alone.

### Tests

`npm test` (Vitest) covers the context builder, routine parsing/import, the v5→v6 migration and the API route
with mocked `fetch`. `npm run test:e2e` runs the Playwright (Pixel 7) specs, including `tests/e2e/coach.spec.ts`
with `/api/coach` mocked, so no real key is needed.
