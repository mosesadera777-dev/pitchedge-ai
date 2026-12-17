# PitchEdge AI

**Transparent football match predictions with a verifiable track record.**

PitchEdge AI turns public league data into home / draw / away probabilities, a confidence score and a
plain-English breakdown of the factors behind every prediction. Picks can be tracked and settled so
the model's real hit rate is always visible.

> **Disclaimer.** PitchEdge AI predictions are statistical estimates for informational and educational
> purposes only. They are not guarantees of any outcome and are not financial or betting advice.
> If you choose to gamble, you must be of legal age in your jurisdiction and only stake what you can
> afford to lose ([BeGambleAware](https://www.begambleaware.org) · [NCPG](https://www.ncpgambling.org)).

---

## Features

| Area | What it does |
| --- | --- |
| **Fixtures dashboard** | Upcoming 7-day fixtures grouped by local day, with search, league, date and signal-tier filters. |
| **Prediction breakdown** | Probability split, model pick, confidence, expected goals, fair odds, key factors, form and season trends side by side. |
| **Value check** | Enter a bookmaker's odds to see expected value and a quarter-Kelly stake against your bankroll. |
| **Player props** | Anytime goalscorer, 1+ shot on target, assist and card probabilities with expected minutes and season form for every upcoming fixture — live from API-Football when `API_FOOTBALL_KEY` is set. |
| **Standings** | Live tables for the Premier League, La Liga, Bundesliga, Serie A and Ligue 1, including recent form. |
| **Analytics** | Signal distribution, confidence by league, highest-probability picks and league scoring profiles. |
| **Track record** | Save picks to Postgres, settle them as Won / Lost / Void, and see hit rate, ROI, a cumulative units chart and accuracy by tier. |
| **Admin auth** | Public read-only site; a password-protected admin session unlocks saving, settling and deleting picks. |
| **SEO & sharing** | Per-page titles and descriptions, canonical URLs, OpenGraph / Twitter cards with a 1200×630 image, `robots.txt` and `sitemap.xml`. |
| **Trust pages** | Methodology, Privacy Policy and Terms of Use, linked from the footer next to the responsible-gambling disclaimer. |
| **Demo mode** | Works out of the box with no API keys: a deterministic sample dataset runs through the same model. |
| **Resilience** | Upstream timeouts, rate limits and outages fall back gracefully, with clear UI states. |

UI: a dark, mobile-first dashboard with loading skeletons, empty and error states, keyboard-accessible
dialogs and reduced-motion support.

## Tech stack

- **Next.js 16** (App Router, Route Handlers, Proxy, Turbopack) · **React 19** · **TypeScript** (strict)
- **Tailwind CSS v4** · **lucide-react** icons · **Recharts** charts
- **SWR** for client-side data fetching, caching and revalidation
- **Neon serverless Postgres** for the track record
- **football-data.org v4** for fixtures and standings · **API-Football v3** (optional) for player statistics
- **jose** + Web Crypto for signed admin sessions (runs natively on Workers)
- **Cloudflare Workers** via **@opennextjs/cloudflare** (also runs on Vercel / any Node host)
- **Vitest** for unit tests · **ESLint** (`eslint-config-next`) · GitHub Actions CI

## Architecture

```
app/
  page.tsx, standings/, analytics/, players/, history/, settings/   ← routes (thin server components)
  methodology/, privacy/, terms/   ← trust pages · robots.ts, sitemap.ts ← SEO
  api/
    matches/route.ts     GET  fixtures + predictions (live → demo fallback), CDN-cached
    standings/route.ts   GET  ?league=PL|PD|BL1|SA|FL1 (whitelisted), CDN-cached
    history/route.ts     GET (public) · POST / PATCH / DELETE (admin only, validated, no-store)
    auth/login|logout|session   admin session cookie (rate-limited, CSRF-checked)
    players/route.ts     GET  player prop projections (live → demo fallback), CDN-cached
    health/route.ts      GET  which services are configured (booleans only)
src/
  lib/
    prediction.ts        rating model → probabilities, confidence, pick, key factors (pure, tested)
    football-data.ts     typed API client: timeouts, error mapping, fetch-level revalidation (server-only)
    matches-service.ts   joins fixtures + tables → predictions; demo fallback (server-only)
    api-football.ts      API-Football client: quota guard, per-minute budget, negative caching
    edge-cache.ts        layered cache: memory → Cloudflare Cache API → optional KV, stale-if-error
    player-props.ts      per-90 shrinkage + Poisson projections, team-name matching (pure, tested)
    props-service.ts     joins fixtures + player stats → projections; demo fallback (server-only)
    site.ts              canonical URL + per-page metadata (OpenGraph, Twitter)
    track-record.ts      validation, P/L, hit-rate/ROI aggregation (pure, tested)
    demo-data.ts         seeded sample tables + fixtures
    db.ts                Neon client + schema-missing detection (server-only)
    auth.ts              JWT sessions (jose/HS256), constant-time password check
    security.ts          CSRF origin check, size-limited JSON body reader, safe errors
    write-guard.ts       auth → CSRF → session → rate limit, applied to every write
    rate-limit.ts        Workers Rate Limiting bindings, in-memory fallback
    csp.ts               nonce-based Content-Security-Policy builder
proxy.ts                 per-request CSP nonce (Next 16 Proxy, formerly middleware)
wrangler.jsonc · open-next.config.ts   Cloudflare Workers deployment
  hooks/                 SWR data hooks, localStorage preferences (hydration-safe)
  components/            Dashboard, MatchCard, MatchDetail, StandingsTable, HistoryLedger, …
db/schema.sql            idempotent schema / migration
tests/                   Vitest unit tests
```

**Data flow:** the browser calls `/api/*` through SWR. Route handlers call football-data.org server-side
(API keys never reach the client). Upstream responses are cached by Next's fetch cache (fixtures
15 min, tables 1 h), and route responses carry `CDN-Cache-Control` so a CDN can absorb traffic within
the free tier's 10 requests/minute limit. Kickoff times are sent as UTC ISO strings and formatted in the
viewer's own timezone.

### The prediction model

1. **Team rating** = points per game + 0.35 × goal difference per game + 0.15 × (recent-form PPG − season PPG).
2. **Δ** = home rating − away rating + 0.30 home advantage.
3. **Ordered-logit split:** P(home) = σ(0.95·Δ − 0.5), P(away) = σ(−0.95·Δ − 0.5), and the draw takes the rest.
4. **Shrinkage:** blended 85/15 with league-average priors (45 / 27 / 28) to avoid overconfidence, then
   rounded to whole percentages that always sum to exactly 100.
5. **Confidence** reflects how decisive the split is, discounted for small samples, missing form or missing tables.
6. **Pick and tier:** a clear favourite (≥ 62%) gets a straight win pick; otherwise a win-or-draw (double
   chance) pick. Each fixture is tiered *Strong signal*, *Lean*, *Volatile* or *No edge*.

### Player props

For each player in an upcoming fixture (season stats from API-Football's top scorers, top assists and top
cards leaderboards):

1. **Per-90 rates** for goals, assists, shots on target and cards are shrunk toward positional baselines
   worth four full matches: `(events + prior × 4) / (90s played + 4)`.
2. **Expected minutes** = average minutes per appearance × (0.80 + 0.15 × start share).
3. **Fixture scaling:** attacking rates × (team's expected goals in this match ÷ its season goals per game),
   clamped to 0.6–1.5; card rates × (referee's cards per match ÷ 4.2) when the referee is known.
4. **Probabilities** use a Poisson model, P(≥ 1) = 1 − e^(−λ), capped at 80% (95% for shots on target).
   Regular penalty takers get a small goal-rate boost.

Lineups and injuries are not known in advance, so every projection assumes the player is available.

"Fair odds" are simply `100 / pick probability`. They are not bookmaker prices. Use the value check
in the match drawer to compare them with real odds.

## Getting started

**Prerequisites:** Node.js 20.9+ (22 recommended) and npm.

```bash
git clone https://github.com/<you>/pitchedge-ai.git
cd pitchedge-ai
npm install
cp .env.example .env.local   # optional: the app runs in demo mode without it
npm run dev
```

Open http://localhost:3000.

### Environment variables

| Variable | Required | Purpose |
| --- | --- | --- |
| `FOOTBALL_DATA_API_KEY` | No | Live fixtures and standings. Free key: https://www.football-data.org/client/register |
| `DATABASE_URL` | No | Postgres connection string (Neon recommended) for the track record. |
| `ADMIN_PASSWORD` | For writes | Password for the admin sign-in at `/login`. Use a long random value. |
| `JWT_SECRET` | For writes | Signs session cookies. **At least 32 characters**; generate with `openssl rand -base64 48`. Rotating it signs everyone out. |
| `API_FOOTBALL_KEY` | No | Live player props from [API-Football](https://www.api-football.com) (`v3.football.api-sports.io`). Free key: https://dashboard.api-football.com/register (100 requests/day). |
| `API_FOOTBALL_SEASON` | No | Force the season (start year, e.g. `2024`). Defaults to the current season. |
| `SITE_URL` | Recommended | Public URL, e.g. `https://pitchedge.example.com`, used for canonical links, OpenGraph, `sitemap.xml` and `robots.txt`. Falls back to the request's Host header. |
| `CONTACT_EMAIL` | No | Contact address shown on the Privacy Policy and Terms pages. |
| `ALLOWED_ORIGINS` | No | Extra comma-separated origins allowed to make state-changing requests (e.g. a custom domain behind a proxy). |

Without `FOOTBALL_DATA_API_KEY` the app serves demo data. Without `API_FOOTBALL_KEY` the Player Props page shows
clearly-labelled demo projections (synthetic role players such as "MCI Striker", never real names). Without `DATABASE_URL` the Track Record page
shows setup instructions to the admin, and a "coming soon" notice to visitors. Without `ADMIN_PASSWORD` + `JWT_SECRET`, **all writes are disabled (fail closed)**
and the site is read-only. `.env*` and `.dev.vars*` files are git-ignored; only the `*.example` templates are tracked.

### Database setup (track record)

1. Create a free project at [neon.tech](https://neon.tech) and copy the connection string into `DATABASE_URL`.
2. Apply the schema once (it's idempotent, so re-run it after upgrades):

   ```bash
   psql "$DATABASE_URL" -f db/schema.sql
   ```

   You can also paste `db/schema.sql` into the Neon SQL editor. If you're upgrading from v0.1, this adds the
   `match_id`, `kickoff` and `settled_at` columns plus a unique index that prevents duplicate saves.

## Security

| Control | Implementation |
| --- | --- |
| **Admin sessions** | `POST /api/auth/login` checks `ADMIN_PASSWORD` with a constant-time comparison (SHA-256 both sides, XOR compare) and issues a 12-hour HS256 JWT (`jose`) in a `pe_session` cookie: `HttpOnly; Secure; SameSite=Lax; Path=/`. |
| **Authorization** | Every `POST`/`PATCH`/`DELETE` on `/api/history` runs `guardWrite`: auth configured → same-origin → valid session → rate limit, *before* the body is read or the DB is touched. Read-only pages and `GET` endpoints stay public. Write buttons are hidden or locked for signed-out visitors. |
| **CSRF** | State-changing routes require an `Origin` header that matches the site (or `Sec-Fetch-Site: same-origin`), on top of `SameSite=Lax` cookies. Requests with no provenance are rejected. |
| **Input hardening** | `Content-Type: application/json` enforced (415); body size capped while streaming (413: 1 KB login, 4 KB create, 512 B settle, no body on delete); strict schemas that reject unknown keys and wrong types (400); ids are bounded positive integers. |
| **Rate limiting** | Login: 5/min per IP. Writes: 30/min per IP. Uses Cloudflare's native Rate Limiting bindings on Workers, with an in-memory fallback (best-effort, per instance) elsewhere. Returns `429` + `Retry-After`. |
| **Error hygiene** | Database and upstream errors are logged server-side only; clients get generic messages, never SQL, connection strings or stack traces. |
| **Headers** | Pages: nonce-based `Content-Security-Policy` (`script-src 'self' 'nonce-…' 'strict-dynamic'`, `object-src 'none'`, `frame-ancestors 'none'`, …). APIs: `default-src 'none'`. Everywhere: `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy`, HSTS, `Cross-Origin-Opener-Policy`. |
| **Open redirects** | The `/login?next=` target must be a same-site relative path. |

Notes:
- The CSP nonce needs per-request rendering, so all pages are dynamic. They're thin shells (data comes from SWR), so this is cheap.
- `style-src` allows `'unsafe-inline'` because React style attributes and the chart library need it. Inline styles cannot execute script.
- The in-memory rate limiter is per instance. On Workers the native bindings are shared per Cloudflare location. For stricter global limits, add a Cloudflare WAF rate-limiting rule on `/api/auth/login`.

## Scripts

| Command | Description |
| --- | --- |
| `npm run dev` | Start the dev server |
| `npm run build` | Production build |
| `npm start` | Serve the production build |
| `npm run lint` | ESLint |
| `npm run typecheck` | TypeScript (`tsc --noEmit`) |
| `npm test` | Vitest unit tests |
| `npm run check` | Lint, typecheck, tests and `next build` |
| `npm run build:cf` | Build the Cloudflare Workers bundle into `.open-next/` |
| `npm run preview:cf` | Build, then run the worker locally in `workerd` (reads `.dev.vars`) |
| `npm run deploy:cf` | Build and deploy to Cloudflare Workers |
| `npm run cf-typegen` | Generate `cloudflare-env.d.ts` types for bindings |

## Deployment

### Cloudflare Workers (recommended)

The app deploys to Workers through [`@opennextjs/cloudflare`](https://opennext.js.org/cloudflare). The worker config is
in `wrangler.jsonc`: `compatibility_date: 2024-12-30`, the `nodejs_compat`, `global_fetch_strictly_public` and
`no_handle_cross_request_promise_resolution` flags, the `ASSETS` binding, and two native rate-limiter bindings.

1. **Log in to Cloudflare** (once):
   ```bash
   npx wrangler login
   ```
2. **Set the secrets.** Each command prompts for the value, so nothing lands in your shell history or in git:
   ```bash
   npx wrangler secret put ADMIN_PASSWORD
   npx wrangler secret put JWT_SECRET            # e.g. output of: openssl rand -base64 48
   npx wrangler secret put DATABASE_URL          # optional
   npx wrangler secret put FOOTBALL_DATA_API_KEY # optional
   npx wrangler secret put API_FOOTBALL_KEY      # optional: live player props
   ```
   `SITE_URL` is not a secret: add it under `"vars"` in `wrangler.jsonc` or as a plain-text variable in the dashboard.
   You can also add them in the dashboard under **Workers & Pages → pitchedge-ai → Settings → Variables and Secrets**, as type *Secret*.
3. **Create the database schema** (once): run `db/schema.sql` against `DATABASE_URL` (see above).
4. **Deploy:**
   ```bash
   npm run deploy:cf
   ```
   This prints your `*.workers.dev` URL. Add a custom domain under the Worker's **Settings → Domains & Routes**.

**Local Workers preview:** copy `.dev.vars.example` to `.dev.vars`, fill it in, then run `npm run preview:cf`. This
runs the real Workers runtime (`workerd`) at http://localhost:8787.

**Runtime notes:**
- Everything server-side uses Web-standard APIs: `fetch`, Web Crypto and `jose` for auth, and Neon's HTTP driver (`@neondatabase/serverless`). There are no Node-only modules on the request path.
- football-data.org responses are cached in-process per isolate (Next's fetch cache isn't persisted on Workers without an R2 incremental cache), which keeps traffic within the free-tier limit. For persistent caching, see [OpenNext caching](https://opennext.js.org/cloudflare/caching).
- Next 16 runs `proxy.ts` (used only for the CSP nonce) on the Node runtime. OpenNext marks Node middleware on Workers as **experimental**. It was verified working in `workerd`, but if a future upgrade breaks it, delete `proxy.ts`, remove `await headers()` from `app/layout.tsx`, and set a static CSP in `next.config.ts` instead.
- **API-Football quota (100 requests/day on the free plan).** Player stats are cached for 12 hours and served
  stale for up to 3 days if the provider fails. Each refresh costs at most 3 requests per league. The client
  tracks `x-ratelimit-requests-remaining` and stops calling when 10 or fewer requests remain until UTC midnight.
  It also spends at most 8 requests a minute per isolate, and backs off after plan or key errors (1–6 h) so a
  misconfiguration can't drain the quota. Caches are layered: in-memory, then the Cloudflare Cache API (per
  location, not available on `*.workers.dev`), then an **optional KV namespace** that is shared worldwide. For global
  traffic, enable KV so the quota is spent once per 12 hours rather than once per location:
  ```bash
  npx wrangler kv namespace create PROPS_CACHE
  ```
  Then add `"kv_namespaces": [{ "binding": "PROPS_CACHE", "id": "<id>" }]` to `wrangler.jsonc` (a commented example is
  included). If the quota or the provider is unavailable, the page falls back to cached or demo data and never errors.
- **Season coverage:** some API-Football free plans only include past seasons. If so, the props page explains
  this and shows demo data. Set `API_FOOTBALL_SEASON` to a covered season or upgrade the plan.
- The bundle is about 1.5 MB gzipped, within the Workers free-plan limit of 3 MB.

### Vercel

1. Import the repo at [vercel.com/new](https://vercel.com/new).
2. Add the same environment variables under **Settings → Environment Variables**.
3. Deploy.

### Any Node host

```bash
npm ci && npm run build
PORT=3000 npm start
```

Set the same environment variables on the host. `GET /api/health` reports which services are configured, which
makes it useful as a health check.

## API reference

| Endpoint | Description |
| --- | --- |
| `GET /api/matches[?demo=1]` | `{ source: "live" \| "demo" \| "demo-fallback", reason?, generatedAt, matches[] }` |
| `GET /api/standings?league=PL[&demo=1]` | League table. `400` for unsupported leagues, `502` if upstream fails. |
| `GET /api/players[?demo=1]` | `{ source, reason?, generatedAt, statsAsOf?, providers[], players[] }`: per-fixture player projections. |
| `GET /api/history` | `{ configured, predictions[], stats }` |
| `POST /api/history` 🔒 | Save a pick. `201` created, `409` already tracked. |
| `PATCH /api/history` 🔒 | `{ id, result: "PENDING" \| "WON" \| "LOST" \| "VOID" }`. P/L is computed server-side. |
| `DELETE /api/history?id=` 🔒 | Remove a pick. |
| `POST /api/auth/login` | `{ password }` → sets the session cookie. `401` wrong password, `429` rate-limited. |
| `POST /api/auth/logout` | Clears the session cookie. |
| `GET /api/auth/session` | `{ authenticated, authConfigured }` |
| `GET /api/health` | Service configuration and model version. |

🔒 = admin session required. Write requests must be same-origin, `application/json`, and within the size limits.
Errors: `401` not signed in, `403` cross-origin, `413` too large, `415` wrong content type, `429` rate-limited,
`503` auth or DB not configured.

## Known limitations and roadmap

- **Single admin.** Auth is one shared admin password, which suits a personal deployment. Multi-user accounts
  would need a user table or an identity provider (e.g. Cloudflare Access, Auth.js).
- **Manual settlement.** Picks are settled by hand. Auto-settling from final scores is a natural next step.
- **Player props** use season-level leaderboards (about 20 players per board per league), so squad players outside
  the leaders aren't projected. They also don't know lineups or injuries.
- The model uses season aggregates only: no injuries, lineups or market odds. Treat outputs accordingly.

## License

Private project. All rights reserved.
