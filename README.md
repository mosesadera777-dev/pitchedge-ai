# PitchEdge

**Transparent football match predictions with a verifiable track record.**

PitchEdge turns public league data into home / draw / away probabilities, a confidence score and a
plain-English breakdown of the factors behind every prediction. Picks can be tracked and settled so
the model's real hit rate is always visible.

> **Disclaimer.** PitchEdge predictions are statistical estimates for informational and educational
> purposes only. They are not guarantees of any outcome and are not financial or betting advice.
> If you choose to gamble, you must be of legal age in your jurisdiction and only stake what you can
> afford to lose ([BeGambleAware](https://www.begambleaware.org) · [NCPG](https://www.ncpgambling.org)).

---

## Features

| Area | What it does |
| --- | --- |
| **Fixtures dashboard** | Upcoming 7-day fixtures grouped by local day, with search, league, date and signal-tier filters. |
| **Prediction breakdown** | Probability split, model pick, confidence, expected goals, fair odds, key factors, form and season trends side by side. Within 3 days of kickoff, a **Team news** panel lists injuries and suspensions (with season goals/assists for leaderboard players) and, about 30 minutes before kickoff, the confirmed starting XIs (API-Football). |
| **+EV edge calculator** | On every fixture card and in the match drawer, **Compare with bookmaker odds**: pick an outcome (model pick, home, draw or away), type decimal odds such as `2.15`, and instantly see the bookmaker's implied probability, PitchEdge's calibrated probability, the edge in points and a **+EV / −EV** badge (plus fair odds and a quarter-Kelly stake in the drawer). Runs entirely in the browser — no API calls. |
| **Player props** | Anytime goalscorer, 1+ shot on target, assist and card probabilities with expected minutes and season form for every upcoming fixture — live from API-Football when `API_FOOTBALL_KEY` is set. |
| **Betslips** | A model-curated **Daily Top-5 Slip** and a conservative **Safe Weekly Slip**, with per-leg probability, fair odds, confidence badge and reasoning, combined probability and odds, risk-variance metrics and a 1-click **Copy Slip**. Each slip is frozen per UTC day or ISO week, so every visitor sees the same picks. With a database, every live slip is **archived and auto-graded** — a public **Recent Graded Slips** section shows past slips with hit counts (e.g. `4/5 legs hit`), final scores and per-leg results. |
| **Jackpot Analyzer** | Type any operator (e.g. SportPesa, Betika, Odibets, MozzartBet, 1xBet, Betway, DraftKings, FanDuel or a custom pool), paste a fixture list with optional odds or auto-load a 13–17 match weekend slate. Every match gets **exactly one pick — `1`, `X` or `2`** — with its 1X2 probabilities, a 1–100 confidence score and 1–2 key reasons. Teams outside the football-data.org leagues (Segunda División, League Two, Liga I, Pro League, National…) are looked up on API-Football: table, home/away records, form and head-to-head. With `THE_ODDS_API_KEY` set, **live 1X2 bookmaker odds** from The Odds API (top leagues and lower divisions) are de-vigged and blended in, and each leg shows its live market odds. Legs kicking off within 3 days get a team-news line (injuries; lineups near kickoff) with **KEY ABSENCE** / **LINEUPS IN** chips, and moved prices get a **MOVED** chip. Legs are flagged **ANCHOR**, **DRAW WATCH**, **UPSET ALERT** or **LOW DATA**, and the ticket can be copied or downloaded. |
| **Second opinion & weather** | Every top-league match shows **ClubElo**'s independent 1X2 forecast next to ours (flagged when they differ by 10+ points), and within 3 days of kickoff the team-news panel adds the **kickoff weather** at the venue (Open-Meteo) with heavy-rain / strong-wind / snow flags. Both are context only. |
| **Telegram channel** | Optional: the Daily Top-5 and Safe Weekly slips are posted to your Telegram channel when published, each slip's result (won or lost) once graded, and a Monday review of last week's forecasts and slips. |
| **Standings** | Live tables for the Premier League, La Liga, Bundesliga, Serie A and Ligue 1, including recent form. |
| **Analytics** | Signal distribution, confidence by league, highest-probability picks and league scoring profiles, plus the **live track record** (forecasts logged before kickoff and graded from official scores) and the walk-forward backtest, benchmarked against bookmakers' **closing odds** (Football-Data.co.uk). |
| **Track record** | Save picks to Postgres, settle them **automatically from official football-data.org full-time scores** (admin **Auto-Settle Finished Matches** button) or manually as Won / Lost / Void, and see hit rate, ROI, a cumulative units chart and accuracy by tier. |
| **Admin auth** | Public read-only site; a password-protected admin session unlocks saving, settling and deleting picks. |
| **SEO & sharing** | Per-page titles and descriptions, canonical URLs, OpenGraph / Twitter cards with a 1200×630 image, `robots.txt` and `sitemap.xml`. |
| **Trust pages** | Methodology, Privacy Policy and Terms of Use, linked from the footer next to the responsible-gambling disclaimer. |
| **Demo mode** | Works out of the box with no API keys: a deterministic sample dataset runs through the same model. |
| **Monitoring & abuse protection** | Optional Sentry error reporting (server and browser, scrubbed of personal data), a Cloudflare Turnstile bot check on the public Jackpot Analyzer, and cookieless Cloudflare Web Analytics. |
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
  betslips/, jackpots/             ← slip builder + jackpot analyzer
  methodology/, privacy/, terms/   ← trust pages · robots.ts, sitemap.ts ← SEO
  api/
    matches/route.ts     GET  fixtures + predictions (live → demo fallback), CDN-cached
    standings/route.ts   GET  ?league=PL|PD|BL1|SA|FL1 (whitelisted), CDN-cached
    history/route.ts     GET (public) · POST / PATCH / DELETE (admin only, validated, no-store)
    auth/login|logout|session   admin session cookie (rate-limited, CSRF-checked)
    players/route.ts     GET  player prop projections (live → demo fallback), CDN-cached
    slips/route.ts       GET  frozen daily + weekly slips, CDN-cached
    slips/archive        GET  public archive of past slips with graded legs (shared-cache, 2 min)
    settle/auto          POST admin only: auto-settle pending picks + grade archived slips
    jackpots/slate       GET  ?size=13..17 weekend slate from upcoming fixtures
    jackpots/analyze     POST public, same-origin, rate-limited, validated jackpot analysis
    health/route.ts      GET  which services are configured (booleans only)
src/
  lib/
    prediction.ts        rating model → probabilities, confidence, pick, key factors (pure, tested)
    football-data.ts     typed API client: timeouts, error mapping, fetch-level revalidation (server-only)
    matches-service.ts   joins fixtures + tables → predictions; demo fallback (server-only)
    api-football.ts      API-Football client: quota guard, per-minute budget, negative caching
    fdcouk.ts            Football-Data.co.uk CSVs: parser, de-vig, result join for xG and closing odds (pure, tested)
    clubelo.ts           ClubElo fixtures CSV → 1X2 second opinion, matched by country/date/names (cached, tested)
    weather.ts           Open-Meteo geocoding + kickoff-hour forecast, condition flags (cached, tested)
    telegram.ts          Telegram Bot API messages for slips and results; notify-service.ts posts each once
    sentry.ts            SDK-free Sentry envelope reporter with scrubbing and de-duplication
    turnstile.ts         Cloudflare Turnstile verification and the signed bot-check pass cookie
    edge-cache.ts        layered cache: memory → Cloudflare Cache API → optional KV, stale-if-error
    player-props.ts      per-90 shrinkage + Poisson projections, team-name matching (pure, tested)
    props-service.ts     joins fixtures + player stats → projections; demo fallback (server-only)
    slips.ts             market pricing, risk-adjusted leg ranking, daily/weekly slips (pure, tested)
    jackpot.ts           single 1/X/2 picks, reasons, classification, parser, validation (pure, tested)
    jackpot-model.ts     per-fixture 1X2 model: venue splits, form, head-to-head, confidence (pure, tested)
    team-data-service.ts team lookup: football-data.org tables → API-Football (cached, budgeted)
    standings-service.ts shared-cached overall + home/away tables for every football-data.org league
    slips-service.ts     per-day / per-week frozen slips in the shared edge cache (server-only)
    jackpot-service.ts   slate builder; resolves each leg from team data, odds or both (server-only)
    shared-cache.ts      process-wide layered cache (memory → Cache API → optional KV)
    site.ts              canonical URL + per-page metadata (OpenGraph, Twitter)
    track-record.ts      validation, P/L, hit-rate/ROI aggregation (pure, tested)
    settlement.ts        pick-text parsing, 1X2 / DC / DNB / O-U / BTTS grading, void rules (pure, tested)
    settlement-service.ts auto-settlement, slip archiving + throttled grading (server-only)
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

**Dixon-Coles scoreline model (v2, used whenever a league's season results are loaded):**

1. **Team strengths.** Each team gets an attack multiplier A and a defence multiplier D (1.00 = league average),
   plus a league home-advantage multiplier H, fitted to this season's finished results (football-data.org;
   last season is added early in the season). Expected goals: λ = M·H·A<sub>home</sub>·D<sub>away</sub> and
   μ = M·A<sub>away</sub>·D<sub>home</sub>.
2. **Time decay.** Each past match is weighted exp(−ln 2 · age / 120 days), so recent form counts most, and each team
   gets 3 pseudo-games at league average so small samples are shrunk toward average.
3. **Fitting.** Weighted Poisson maximum likelihood by iterative proportional fitting, then the Dixon-Coles low-score
   correction ρ (which fixes independent Poisson's underestimate of 0-0 and 1-1) by weighted likelihood.
4. **Scoreline grid.** Every score from 0-0 to 10-10 gets a probability, giving 1X2, over/under 2.5, both teams to
   score and the likeliest exact scores from one distribution.
5. **Validation.** A strict walk-forward backtest refits weekly using only earlier results and reports log-loss,
   Brier score and how often the favourite won, against the previous ratings model and naive base rates, per league
   (`GET /api/model/accuracy`, Analytics page).
6. **Rest days (v2.1).** Days since each team's previous match come from league results plus every fixture in the
   7-day window (all competitions). A side on fewer than 4 days' rest has its expected goals scored and conceded
   scaled by factors fitted against the Dixon-Coles expectation (shrunk with 25 pseudo-goals toward no effect).
7. **Elo (v2.1).** Margin-weighted Elo (K 20, home +65) is run through the same results, and its rating gap is
   turned into 1X2 probabilities with an ordered-logit link fitted by maximum likelihood. The forecast can be a
   linear blend of Dixon-Coles and Elo at a weight of 0, 20, 35 or 50%.
8. **Decision and calibration.** On the pooled backtest (time split: earlier 70% to choose, most recent 30% to
   verify) the rest adjustment is adopted only if it lowers held-out log-loss by ≥ 0.001, then the Elo weight is
   chosen on the earlier part and kept only if it lowers held-out log-loss by ≥ 0.001, then isotonic calibration of
   that combined forecast is applied only if it lowers held-out log-loss by ≥ 0.002. The decision is cached for 24 h
   and shown on the Analytics page; until 300 backtest predictions exist, the plain Dixon-Coles forecast is used.
9. **Expected goals (v2.2).** For the eight Football-Data.co.uk leagues (PL, Championship, La Liga, Bundesliga,
   Serie A, Ligue 1, Eredivisie, Primeira Liga) the season CSV
   (`https://www.football-data.co.uk/mmz4281/{2627}/{E0}.csv`, free, no key) is joined to the football-data.org
   results by score, date (±1 day, UK vs UTC) and fuzzy team names (each row used once; ambiguous rows skipped).
   Its `HxG`/`AxG` columns let the attack/defence fit use (1−w)·goals + w·xG with w ∈ {0.3, 0.5, 0.7}; ρ is
   still fitted on real scores. Because xG exists only for the current season, the weight gets its own time split
   (earlier 70% / latest 30% of predictions that have xG, ≥ 100 held out) and is adopted only on a ≥ 0.001
   log-loss gain; rest, Elo and calibration are then decided on top of it.
10. **Market benchmark.** The same CSVs carry closing 1X2 odds (market average, else Pinnacle, else Bet365),
   de-vigged proportionally. They are never a model input; the backtest reports the closing market's log-loss on
   the same matches as the model (Analytics → "Market" column). On 2025/26–2026/27 data the market is clearly
   sharper (pooled log-loss 0.984 vs 1.014), which is the honest bar to measure improvements against.
11. **Reasons.** Each pick lists up to 3 goals-based reasons with the numbers behind them (expected goals,
   attack/defence multipliers, table, likeliest score), plus a rest line when one side is short of rest and an Elo
   line when Elo is blended in and rates one side 50+ points stronger.

Results are cached for 12 hours (7 days stale); one `/api/matches` request loads at most 2 uncached leagues and the
accuracy endpoint at most 3, so football-data.org's 10 requests/minute is respected. Backtests cost about 0.2–0.3 s of
CPU per league (about 0.35 s with the v2.1 rest and Elo fits) and are cached for 24 hours (the Workers paid plan's CPU limit is comfortably above this; the free
plan's 10 ms is not). Football-Data.co.uk CSVs are shared-cached for 12 hours (7 days stale; a failed fetch is
not retried for an hour, and the model simply falls back to goals). With the xG variants a backtest costs about
0.4–1.0 s of CPU per league.

**Live track record (forward test).** With `DATABASE_URL` set, every live scheduled fixture's forecast is
upserted into `forecast_log` after `/api/matches` responds (Next `after()`, at most one batch write per 20 minutes).
Rows stop changing at kickoff, so the stored forecast is the last one made before the match. The first forecast is
kept too. Each row also stores what the model used: rest days, Elo gap and blend weight, the rest and calibration
decisions, expected goals and data quality. Rows are graded from football-data.org's official 90-minute score when
someone reads the track record (claimed atomically, at most one check per fixture every 15 minutes). Cancelled,
postponed or moved fixtures are voided and excluded. `GET /api/model/track-record` and the Analytics panel report
log-loss, Brier score and favourite hit rate against a naive 45/27/28 split, by league and model version (groups of
20+), with reliability bands and the latest graded matches. This is the labelled history needed before odds
movement, team news or new model layers can be tested and adopted.

**Ratings model (fallback** for leagues whose results aren't loaded yet, demo mode, and teams with fewer than 4
time-weighted games):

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

### Betslips and jackpots

- **Markets.** Each fixture is priced for 1X2, double chance (1X/X2), draw no bet, over 1.5 goals and under 3.5 goals.
  The totals use a Poisson model on the match's expected goals. A leg's probability is the chance that it doesn't
  lose: with draw no bet, a draw returns the stake.
- **Ranking.** Each leg's score is its probability × (0.6 + 0.4 × confidence), reduced by 15% when table data is
  partial. A leg also needs a minimum fair price: 1.20 on the daily slip and 1.10 on the weekly one. Each slip takes
  one leg per fixture and at most two goal-total legs, so it isn't one correlated bet on goals.
- **Daily Top-5.** Uses today's fixtures (UTC) and tops up from the next 48 hours only if needed.
- **Safe Weekly.** Uses the next 7 days. Every leg must be at least 70% likely not to lose and have confidence of
  50 or more, with a small bonus for home favourites, double-chance cover and tight defences.
- **Slip metrics.** The combined probability assumes the matches are independent. Risk metrics are the expected
  number of losing legs, its standard deviation, the weakest leg and a variance label.
- **Jackpot picks.** Every leg gets exactly one selection — `1`, `X` or `2`, never a double chance — normally the
  outcome with the highest blended probability, with two rules applied as if real money were on the ticket:
  - **Market check:** a heavy market favourite (≥ 60% implied) is never opposed, because the app has no verified
    team news, injury or rotation data that would justify an upset;
  - **Draw catch:** when the sides are within 10 pts, the draw is ≥ 28% and within 3 pts of the top outcome, and the
    game is low-scoring (≤ 2.6 expected goals, or a market draw price of 30%+ when only odds are known), the pick is
    `X`. This gives up at most 3 pts of hit rate on that leg in exchange for not defaulting every coin-flip to `1`.

  A Poisson-binomial distribution gives P(≥ N, N−1, N−2, N−3 correct).
- **Jackpot live odds.** With `THE_ODDS_API_KEY`, the server calls The Odds API v4: `/v4/sports` (free, cached 24 h)
  for the active soccer competitions, then `/v4/sports/{sport_key}/odds?regions=eu,uk&markets=h2h&oddsFormat=decimal`
  only for the leagues the jackpot's fixtures are in (top five plus Eredivisie, Primeira Liga, Championship, League
  One/Two, Segunda División, Belgian First Division, Liga I and more, whenever they are active). Each league call costs
  2 credits and is cached for 45 minutes (stale copies are served for up to 6 hours if a refresh fails); one analysis
  fetches at most 6 leagues, teams whose league is unknown are searched for in the lower divisions within that cap,
  and calls stop while 40 or fewer of the month's credits remain. Every bookmaker's 1X2 is de-vigged (`1/odds`,
  normalised to 100%) and averaged. Demo mode never calls it.
- **Jackpot odds movement.** The first fresh consensus seen for each event is stored in the shared cache until a day
  after kickoff (at most 14 days). Later analyses compare against it; a move of 5 pts or more on any outcome adds a
  **MOVED** chip and a "Market move" reason (possible team news). It is information only and never changes
  probabilities or the pick, because we have no labelled history showing it improves them. Movement is measured
  from when PitchEdge first saw the match, not the bookmakers' true opening price.
- **Team news (match drawer and jackpot).** API-Football fixture ids come from one `/fixtures?date=` call per UTC
  day (cached 6 h and shared by every match and visitor), then `/injuries?fixture=` (cached 3 h). Lineups
  (`/fixtures/lineups?fixture=`) are only requested from 75 minutes before kickoff and are cached 10 minutes until
  both XIs appear, then 6 hours. Matches are found by fuzzy team names in home/away order and kickoff within 6 hours.
  One match-drawer request makes at most 3 calls and one jackpot analysis at most 4 (soonest kickoffs first). News
  never waits for the per-minute window: without a free slot it is deferred and fills in from cache later. It uses
  the jackpot client (stops at 30 requests left in the day), and after a plan, auth or upstream failure it pauses
  (6 h / 1 h / 15 min) instead of retrying on every visit. Season goals/assists come from leaderboards already
  cached by player props, so tagging a **key absence** (ruled out with 3+ goals or assists) costs nothing.
  Team news is shown for context and **never changes probabilities or picks**: there is no labelled history to
  show how much a given absence is worth, and bookmaker prices usually reflect confirmed news already.
- **Jackpot team data.** Each team is looked up, in order:
  1. **football-data.org tables** for PL, La Liga, Bundesliga, Serie A, Ligue 1, Eredivisie, Primeira Liga,
     Championship and Brasileirão (overall, home-only and away-only tables; shared-cached for an hour);
  2. **API-Football** for everything else: team search → the team's league row (position, points, goals,
     home/away records, last-5 form), plus the last 10 head-to-head meetings when both teams are found there.
  Team ids are cached for 30 days, standings for 12 hours, head-to-head for 24 hours and "not found" for 7 days.
  One analysis makes at most 12 API-Football calls, jackpot lookups stop while 30 or fewer requests remain in the
  day (so player props keep working), and the jackpot client spends at most 5 calls a minute
  (`API_FOOTBALL_MINUTE_BUDGET` raises this on paid plans). Lookups never trip API-Football's 10 requests/minute
  free limit: legs with no market price are looked up first and may wait up to 20 s in total for a free slot, legs that
  live or pasted odds already price only use slots that are free right now, head-to-head only uses spare slots, and
  anything left is deferred (named in the notes) and fills in from cache on the next run. Team names are matched
  after removing accents and club affixes (`Balompié`, `CF`, `FC`, `1. FC`, `VfL`, and `United` / `Town` when the
  rest of the name matches exactly), so "Albacete Balompie" finds "Albacete" and "Colchester United" finds "Colchester". On the free plan a long list of new lower-league teams
  fills in over a couple of runs; every answer is cached, so re-running is cheap.
- **Jackpot probabilities.** Same rating curve as the match model. Home-only / away-only records count for 35% of
  a team's rating once it has played 4+ games at that venue (the fixed home bonus is reduced to match), head-to-head
  is blended in at up to 15%, ratings from different leagues are shrunk by 30%, and 30% of the split comes from a
  Poisson scoreline model on goals scored and conceded (which raises the draw in low-scoring matchups). Market
  probabilities (your pasted odds first, otherwise the live consensus) are blended 60/40 market/model when 3+
  bookmakers price the game, 50/50 otherwise. If only one team is found, it is rated against an average side from its
  own league; if neither is found and there are no odds, the leg is shown as **not priced** (LOW DATA, with the
  reason) — no generic 45/27/28-style numbers are presented as analysis.

### Automated settlement and the slip archive

- **Grading.** Picks and slip legs are graded on the official **90-minute** score from football-data.org
  (`regularTime` when a match went to extra time, otherwise `fullTime`). Supported markets: 1X2, double chance
  (1X / X2 / 12), draw no bet (draw = void), over/under on half and whole lines (whole-line exact = void) and both
  teams to score. The model's own wording (`"Arsenal to win"`, `"Arsenal win or draw"`) is parsed against the stored
  `Home vs Away` label; anything ambiguous is left **pending for manual settlement** rather than guessed.
- **Void rules.** Cancelled → void. Postponed / suspended, or moved more than 48 h from the original kick-off →
  void once 48 h have passed. An archived leg with no published result a week after kick-off → void.
- **Auto-settle.** `POST /api/settle/auto` (admin, same-origin, rate-limited) reads up to 100 pending picks whose
  kick-off was at least 115 minutes ago, fetches their results in batches of 25 via `/matches?ids=` (one upstream
  request per batch, cached for 2 minutes) and updates only rows that are still `PENDING`, so a manual settlement is
  never overwritten. P/L is computed server-side. Demo picks and unparseable wording are reported back. Manual
  Won / Lost / Void buttons remain as the fallback.
- **Slip archive.** The first time a live slip is generated for a UTC day / ISO week it is inserted into
  `slip_snapshots`; if another instance archived one first, that snapshot is served instead, so the archive and
  the page always match. Demo, fallback and empty slips are never archived. Pending slips are graded lazily when
  the public archive is read — each slip is claimed atomically and re-checked at most every 15 minutes, and the
  archive response itself is shared-cached for 2 minutes — or immediately by the admin auto-settle action.

"Fair odds" are simply `100 / pick probability`. They are not bookmaker prices. Use the +EV edge calculator
on a fixture card or in the match drawer to compare them with real odds.

### Free integrations

| Service | What it adds | Setup |
| --- | --- | --- |
| **ClubElo** (`api.clubelo.com/Fixtures`, HTTP only, no key) | Independent 1X2 for PL, Championship, La Liga, Bundesliga, Serie A, Ligue 1, Eredivisie and Primeira Liga fixtures. Shown in the match drawer and stored in `forecast_log.context` so the two can be compared on graded matches later. Not a model input. | Nothing. Cached 6 h (24 h stale); a failure backs off for 1 h. |
| **Open-Meteo** (no key) | Kickoff-hour weather at the venue (city from the API-Football fixture, geocoded once and cached 30 days; forecast cached 1 h), with heavy rain, snow, strong wind, freezing and heat flags. Context only. | Nothing. Needs `API_FOOTBALL_KEY` for the venue. Open-Meteo's free tier is rate-limited per IP; when refused, the weather line is simply left out (15 min back-off). |
| **Cloudflare Turnstile** | Bot check on live Jackpot Analyzer requests, the one public endpoint that spends API quota per request. Invisible unless Cloudflare wants a click; a solved check leaves a signed, HttpOnly `pe_human` cookie valid 2 h (path `/api/jackpots`). Demo analyses skip it. CSP adds `challenges.cloudflare.com` only when enabled. | Create a widget for your hostname; set both keys. |
| **Cloudflare Web Analytics** | Cookieless page views and Core Web Vitals. | Add the site in Web Analytics; set `CF_WEB_ANALYTICS_TOKEN`. |
| **Sentry** | Unhandled server errors (`instrumentation.ts`), errors the app catches and logs (`console.error` with an Error), and browser render errors (relayed through same-origin, rate-limited `POST /api/client-error`). Only error type, message, stack and route path are sent; emails, keys and connection strings are redacted; identical errors are sent once a minute. No SDK, so the Worker bundle is unchanged. | Create a project; set `SENTRY_DSN`. |
| **Telegram** | Posts each Daily/Weekly slip (live data only), each graded slip result and a weekly review of the previous ISO week (forecast log-loss vs a naive split, slips won), each once (claimed in the `notifications` table; a failed post is retried next run; at most 4 posts per run). | Set `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`, `CRON_SECRET` on the Worker, run `db/schema.sql`, then add `CRON_SECRET` as a GitHub repository secret. `.github/workflows/notify.yml` calls the endpoint at 07:23 and 21:47 UTC (and on demand from the Actions tab). |
| **Telegram bot** | Answers `/today`, `/weekly`, `/next`, `/record` and `/help` in a private chat or group, replying in the webhook response (no extra request). Authenticated by a secret Telegram echoes back, derived from the bot token, so nothing extra to configure; rate-limited per chat; logs failures and sends a fallback reply. | Uses `TELEGRAM_BOT_TOKEN` and `CRON_SECRET`. CI calls `POST /api/telegram/setup` after every deploy to register the webhook and command menu. Optional `TELEGRAM_BOT_USERNAME` makes the bot ignore commands addressed to other bots in groups. |
| **Model backtest** | The walk-forward backtest (the Analytics accuracy report), the model decision (xG weight, rest, Elo blend, calibration) and the day's league fits run in GitHub Actions, because they need far more CPU than a Workers request allows. The site stores them in the `model_reports` table and only reads them. | Needs `DATABASE_URL` and the same `CRON_SECRET` / `SITE_URL` as the Telegram workflow. `.github/workflows/backtest.yml` runs daily at 04:37 UTC (and on demand); `scripts/backtest.ts` reads results from `GET /api/model/inputs` and posts to `POST /api/model/report`, both bearer-authenticated. |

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
| `THE_ODDS_API_KEY` | No | Live 1X2 odds for the Jackpot Analyzer from [The Odds API](https://the-odds-api.com) (`api.the-odds-api.com/v4`). Free plan: 500 credits/month. Server-only. |
| `API_FOOTBALL_KEY` | No | Live player props, jackpot lookups for lower leagues and team news (injuries, lineups) from [API-Football](https://www.api-football.com) (`v3.football.api-sports.io`). Free key: https://dashboard.api-football.com/register (100 requests/day). |
| `API_FOOTBALL_SEASON` | No | Force the season (start year, e.g. `2024`). Defaults to the current season. |
| `SITE_URL` | Recommended | Public URL, e.g. `https://pitchedge.example.com`, used for canonical links, OpenGraph, `sitemap.xml` and `robots.txt`. Falls back to the request's Host header. |
| `TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY` | No | Cloudflare Turnstile bot check on live Jackpot Analyzer requests (both needed). Free: Cloudflare dashboard → Turnstile. |
| `CF_WEB_ANALYTICS_TOKEN` | No | Cloudflare Web Analytics beacon token (cookieless page views). Free: Cloudflare dashboard → Web Analytics → add site. |
| `SENTRY_DSN` | No | Error reporting to [Sentry](https://sentry.io) (free Developer plan). |
| `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` | No | Post slips and results to a Telegram channel. Create the bot with @BotFather and make it an admin of the channel. |
| `CRON_SECRET` | With Telegram | 32+ character bearer secret for `POST /api/notify/telegram`; the same value goes in the GitHub `CRON_SECRET` secret. |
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

   **Upgrading to v0.6:** re-run the same file. It adds the `slip_snapshots` table (the public slip archive) and a
   partial index for pending picks. Nothing existing is altered or dropped. No new environment variables are needed:
   auto-settlement uses `FOOTBALL_DATA_API_KEY` and `DATABASE_URL`, and the archive appears on `/betslips` as soon
   as the table exists.

   **Upgrading to v0.12:** re-run the same file. It adds the `forecast_log` table for the live track record. Logging
   starts on its own once the table exists.

## Security

| Control | Implementation |
| --- | --- |
| **Admin sessions** | `POST /api/auth/login` checks `ADMIN_PASSWORD` with a constant-time comparison (SHA-256 both sides, XOR compare) and issues a 12-hour HS256 JWT (`jose`) in a `pe_session` cookie: `HttpOnly; Secure; SameSite=Lax; Path=/`. |
| **Authorization** | Every `POST`/`PATCH`/`DELETE` on `/api/history`, and `POST /api/settle/auto`, runs `guardWrite`: auth configured → same-origin → valid session → rate limit, *before* the body is read or the DB is touched. Read-only pages and `GET` endpoints stay public. Write buttons are hidden or locked for signed-out visitors. |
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
   npx wrangler secret put THE_ODDS_API_KEY      # optional: live jackpot 1X2 odds
   npx wrangler secret put TURNSTILE_SITE_KEY    # optional: bot check (with TURNSTILE_SECRET_KEY)
   npx wrangler secret put TURNSTILE_SECRET_KEY
   npx wrangler secret put CF_WEB_ANALYTICS_TOKEN # optional: cookieless analytics
   npx wrangler secret put SENTRY_DSN            # optional: error reporting
   npx wrangler secret put TELEGRAM_BOT_TOKEN    # optional: Telegram posts (with TELEGRAM_CHAT_ID, CRON_SECRET)
   npx wrangler secret put TELEGRAM_CHAT_ID
   npx wrangler secret put CRON_SECRET           # e.g. output of: openssl rand -hex 32
   ```
   Store even the public values (Turnstile site key, analytics token) as *Secrets*: `wrangler deploy` (and so the
   auto-deploy) replaces plain-text dashboard variables with those in `wrangler.jsonc`, but always keeps secrets.
   `SITE_URL` is not a secret: add it under `"vars"` in `wrangler.jsonc` or as a plain-text variable in the dashboard.
   You can also add them in the dashboard under **Workers & Pages → pitchedge-ai → Settings → Variables and Secrets**, as type *Secret*.
3. **Create the database schema** (once): run `db/schema.sql` against `DATABASE_URL` (see above).
4. **Deploy:**
   ```bash
   npm run deploy:cf
   ```
   This prints your `*.workers.dev` URL. Add a custom domain under the Worker's **Settings → Domains & Routes**.
5. **Auto-deploy from GitHub (optional, recommended).** `.github/workflows/ci.yml` has a `deploy` job that runs
   `npm run deploy:cf` after lint, typecheck, tests and both builds pass on every push to `main` (or from
   **Actions → CI → Run workflow** on `main`). Pull requests are checked but never deployed. To turn it on, add two
   repository secrets under **Settings → Secrets and variables → Actions**:
   - `CLOUDFLARE_API_TOKEN`: create it at **Cloudflare dashboard → My Profile → API Tokens → Create Token** with the
     **Edit Cloudflare Workers** template, limited to your account;
   - `CLOUDFLARE_ACCOUNT_ID`: shown on the Workers & Pages overview page.

   After each deploy the job checks that `/api/health` responds, at `SITE_URL` (a repository variable or secret, e.g.
   your custom domain) if set, otherwise at the `*.workers.dev` URL wrangler prints. A `SITE_URL` *variable* also links
   the deployment on GitHub. Until the two secrets exist, the job
   is skipped with a warning and CI stays green. The runtime secrets from step 2 stay on the Worker and never pass
   through GitHub. Deploys run one at a time in the `production` environment, where you can add required reviewers
   if you want to approve each release.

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
| `GET /api/slips[?demo=1]` | `{ source, reason?, generatedAt, daily, weekly }`: frozen per UTC day / ISO week once built from live data. |
| `GET /api/jackpots/slate?size=13[&demo=1]` | Weekend (Fri–Mon) slate of upcoming fixtures, topped up from the next 7 days. `size` 5–20. |
| `POST /api/jackpots/analyze` | `{ operator?, fixtures: [{ home, away, odds?: [1, X, 2] }] (1–20), demo? }` → one leg per fixture with `pick` (`"1"`, `"X"` or `"2"`), `pickLabel`, `probs`, `confidence` (1–100), `reasons[]`, `dataSources[]`, `dataGaps[]`. Public, but same-origin only, rate-limited to 30/min per IP, 16 KB maximum, strict schema. Legacy `doubles` / `triples` fields are accepted and ignored. |
| `GET /api/history` | `{ configured, predictions[], stats }` |
| `POST /api/history` 🔒 | Save a pick. `201` created, `409` already tracked. |
| `PATCH /api/history` 🔒 | `{ id, result: "PENDING" \| "WON" \| "LOST" \| "VOID" }`. P/L is computed server-side. |
| `DELETE /api/history?id=` 🔒 | Remove a pick. |
| `POST /api/settle/auto` 🔒 | No body. Settles finished pending picks from official scores and grades archived slips. Returns `{ checked, won, lost, void, stillPending, settled[], needsManual[], slips: { checked, graded } }`. `502` / `503` if football-data.org is unavailable or rate-limited. |
| `GET /api/slips/archive` | `{ configured, generatedAt, slips[], summary: { daily, weekly } }`: recent archived slips (14 daily, 8 weekly) with per-leg `result` and `finalScore`, and a `tally` per slip. |
| `POST /api/auth/login` | `{ password }` → sets the session cookie. `401` wrong password, `429` rate-limited. |
| `POST /api/auth/logout` | Clears the session cookie. |
| `GET /api/auth/session` | `{ authenticated, authConfigured }` |
| `GET /api/model/accuracy` | Walk-forward backtest per league: `{ source, leagues[{ code, name, summary: { n, model, modelRest, elo, baseline, baseRate, market?: { n, model, market } } }], pooled, decision: { xg, rest, elo, calibration }, reliability[], pending[] }`, where each score is `{ n, logLoss, brier, accuracy }`. Public, rate-limited. |
| `GET /api/matches/news?id=fd-<id>` | Team news for a fixture on the match list: `{ status: "ok", news: { fixtureId, league, home, away, lineupsConfirmed, checkedAt } }` where each side is `{ team, absences[{ name, status: "out" \| "doubtful", reason, goals?, assists? }], lineup: { formation, coach, startXI[] } \| null }`, or `{ status: "unavailable", reason }`. Public, rate-limited, CDN-cached 5–30 min. |
| `GET /api/model/track-record` | Live forward test: `{ configured, reason?, pending, graded, since, overall, baseRate, byLeague[], byModel[], reliability[], recent[] }`. Public, rate-limited, shared-cached 10 min. |
| `POST /api/telegram/webhook` | Telegram updates. Requires the `X-Telegram-Bot-Api-Secret-Token` header set by `setWebhook`; returns the reply as a `sendMessage` body, `200 {ok:true}` for ignored updates, `401` bad secret, `503` no bot token. |
| `POST /api/telegram/setup` | Registers the webhook and command menu. `Authorization: Bearer <CRON_SECRET>` → `{ bot, webhook, commands, url, pending, lastError }`. |
| `POST /api/notify/telegram` | Scheduled Telegram posts. `Authorization: Bearer <CRON_SECRET>`, no body → `{ posted[], skipped[], failed[], errors[] }` (`errors` holds Telegram's reasons, e.g. "chat not found"). `401` bad secret, `503` not configured (names the setting that is missing or malformed, never its value). |
| `GET /api/model/inputs?league=PL` | For the backtest job. `Authorization: Bearer <CRON_SECRET>` → one league's season results with xG and closing odds; `202 {pending:true}` while still loading. |
| `POST /api/model/report` | For the backtest job. `Authorization: Bearer <CRON_SECRET>`, JSON `{ report, decision, models? }` (≤ 1 MB) → stored in `model_reports`. `400` malformed, `503` without `DATABASE_URL`. |
| `POST /api/client-error` | Browser error relay to Sentry: `{ name?, message, stack?, path?, digest? }`, same-origin, rate-limited, 8 KB max. Always `204`. |
| `GET /api/health` | Service configuration (booleans only) and model version. |

🔒 = admin session required. Write requests must be same-origin, `application/json`, and within the size limits.
Errors: `401` not signed in, `403` cross-origin, `413` too large, `415` wrong content type, `429` rate-limited,
`503` auth or DB not configured.

## Known limitations and roadmap

- **Single admin.** Auth is one shared admin password, which suits a personal deployment. Multi-user accounts
  would need a user table or an identity provider (e.g. Cloudflare Access, Auth.js).
- **Settlement coverage.** Auto-settlement covers picks on football-data.org fixtures with 1X2, double chance,
  draw no bet, half/whole-line totals and BTTS wording. Asian quarter lines, correct scores and demo picks are
  settled manually.
- **Player props** use season-level leaderboards (about 20 players per board per league), so squad players outside
  the leaders aren't projected. They don't use lineups or injuries yet (team news is shown alongside the match).
- The match model uses xG only for the eight Football-Data.co.uk leagues and only from 2026/27 (goals elsewhere), and is fitted per domestic league; cup and European games only
  count towards rest days when they fall in the 7-day fixture window. Injuries and lineups are shown but not modelled:
  turning them into probability changes needs player-level ratings and labelled history. Team news depends on
  API-Football covering the competition and on your plan including the current season. The closing market still beats the model on the backtest. Weather and ClubElo are
  shown, not modelled. Roadmap: ClubElo as a model feature once enough graded forecasts store it, injury-adjusted strengths and a gradient-boosted layer only with a paid data feed and enough labelled history.

## License

Private project. All rights reserved.
