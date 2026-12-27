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

- Set **one** key. If several are set and `SWOLE_COACH_PROVIDER` is not, the order is OpenAI → Anthropic → Gemini.
- Keys are read only in `src/app/api/coach/route.ts` at request time; they are never `NEXT_PUBLIC_*`, never in
  responses, errors or logs. With no key the route returns HTTP 503 `AI Coach API key is not configured yet`.
- Calls use plain `fetch` (no SDKs). Requests are limited to 30 messages × 8,000 chars, a 60 KB workout summary
  and a 200 KB body; provider calls time out after 50 s.
- The endpoint has no user authentication (single-user app): it only rejects cross-origin browser requests.
  Protect the deployment (e.g. Vercel Deployment Protection / WAF rate limits) if the URL is public, since anyone
  who can reach it can spend your API credits.

### Data & privacy

Nothing is sent until you press send. Each request includes the summary built on-device by
`src/lib/coachContext.ts` (weights converted to your Settings unit). Coach chats live in IndexedDB
(`coachThread`/`coachMessage`, Dexie v6) and are **not** included in JSON backups; saved templates (with their
sets/reps/RIR targets) are.

### Tests

`npm test` (Vitest) covers the context builder, routine parsing/import, the v5→v6 migration and the API route
with mocked `fetch`. `npm run test:e2e` runs the Playwright (Pixel 7) specs, including `tests/e2e/coach.spec.ts`
with `/api/coach` mocked, so no real key is needed.
