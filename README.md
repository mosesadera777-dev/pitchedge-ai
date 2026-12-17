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
| **Standings** | Live tables for the Premier League, La Liga, Bundesliga, Serie A and Ligue 1, including recent form. |
| **Analytics** | Signal distribution, confidence by league, highest-probability picks and league scoring profiles. |
| **Track record** | Save picks to Postgres, settle them as Won / Lost / Void, and see hit rate, ROI, a cumulative units chart and accuracy by tier. |
| **Demo mode** | Works out of the box with no API keys: a deterministic sample dataset runs through the same model. |
| **Resilience** | Upstream timeouts, rate limits and outages fall back gracefully, with clear UI states. |

UI: a dark, mobile-first dashboard with loading skeletons, empty and error states, keyboard-accessible
dialogs and reduced-motion support.

## Tech stack

- **Next.js 16** (App Router, Route Handlers, Turbopack) · **React 19** · **TypeScript** (strict)
- **Tailwind CSS v4** · **lucide-react** icons · **Recharts** charts
- **SWR** for client-side data fetching, caching and revalidation
- **Neon serverless Postgres** for the track record
- **football-data.org v4** for fixtures and standings
- **Vitest** for unit tests · **ESLint** (`eslint-config-next`) · GitHub Actions CI

## Architecture

```
app/
  page.tsx, standings/, analytics/, players/, history/, settings/   ← routes (thin server components)
  api/
    matches/route.ts     GET  fixtures + predictions (live → demo fallback), CDN-cached
    standings/route.ts   GET  ?league=PL|PD|BL1|SA|FL1 (whitelisted), CDN-cached
    history/route.ts     GET / POST / PATCH / DELETE track record (validated, no-store)
    health/route.ts      GET  which services are configured (booleans only)
src/
  lib/
    prediction.ts        rating model → probabilities, confidence, pick, key factors (pure, tested)
    football-data.ts     typed API client: timeouts, error mapping, fetch-level revalidation (server-only)
    matches-service.ts   joins fixtures + tables → predictions; demo fallback (server-only)
    track-record.ts      validation, P/L, hit-rate/ROI aggregation (pure, tested)
    demo-data.ts         seeded sample tables + fixtures
    db.ts                Neon client + schema-missing detection (server-only)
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

Without `FOOTBALL_DATA_API_KEY` the app serves demo data. Without `DATABASE_URL` the Track Record page
shows setup instructions and saving is disabled. `.env*` files are git-ignored; only `.env.example` is tracked.

### Database setup (track record)

1. Create a free project at [neon.tech](https://neon.tech) and copy the connection string into `DATABASE_URL`.
2. Apply the schema once (it's idempotent, so re-run it after upgrades):

   ```bash
   psql "$DATABASE_URL" -f db/schema.sql
   ```

   You can also paste `db/schema.sql` into the Neon SQL editor. If you're upgrading from v0.1, this adds the
   `match_id`, `kickoff` and `settled_at` columns plus a unique index that prevents duplicate saves.

## Scripts

| Command | Description |
| --- | --- |
| `npm run dev` | Start the dev server |
| `npm run build` | Production build |
| `npm start` | Serve the production build |
| `npm run lint` | ESLint |
| `npm run typecheck` | TypeScript (`tsc --noEmit`) |
| `npm test` | Vitest unit tests |
| `npm run check` | All of the above: what CI runs |

## Deployment

### Vercel (recommended)

1. Push the repo to GitHub and import it at [vercel.com/new](https://vercel.com/new).
2. Add `FOOTBALL_DATA_API_KEY` and `DATABASE_URL` under **Settings → Environment Variables**.
3. Deploy. `CDN-Cache-Control` headers are honoured automatically.

### Any Node host

```bash
npm ci && npm run build
PORT=3000 npm start
```

Set the same environment variables on the host. `GET /api/health` reports which services are configured,
which makes it useful as a health check.

## API reference

| Endpoint | Description |
| --- | --- |
| `GET /api/matches[?demo=1]` | `{ source: "live" \| "demo" \| "demo-fallback", reason?, generatedAt, matches[] }` |
| `GET /api/standings?league=PL[&demo=1]` | League table. `400` for unsupported leagues, `502` if upstream fails. |
| `GET /api/history` | `{ configured, predictions[], stats }` |
| `POST /api/history` | Save a pick (validated). `201` created, `409` already tracked, `503` DB not configured. |
| `PATCH /api/history` | `{ id, result: "PENDING" \| "WON" \| "LOST" \| "VOID" }`. P/L is computed server-side. |
| `DELETE /api/history?id=` | Remove a pick. |
| `GET /api/health` | Service configuration and model version. |

## Known limitations and roadmap

- **No authentication.** The track record is a single shared ledger, so anyone who can reach the deployment
  can add or settle picks. Add auth (e.g. Auth.js or Clerk) before exposing a public instance with a database.
- **Manual settlement.** Picks are settled by hand. Auto-settling from final scores is a natural next step.
- **Player props** are demo-only, because the football-data.org free tier has no player statistics.
- The model uses season aggregates only: no injuries, lineups or market odds. Treat outputs accordingly.

## License

Private project. All rights reserved.
