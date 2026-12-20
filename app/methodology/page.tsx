import type { Metadata } from "next";
import LegalPage, { LegalSection } from "@/src/components/LegalPage";
import { MODEL_VERSION } from "@/src/lib/prediction";
import { pageMetadata } from "@/src/lib/site";

export const metadata: Metadata = pageMetadata({
  title: "Methodology",
  description:
    "How PitchEdge AI turns league tables and player statistics into match probabilities, confidence scores and player prop projections — and where the model falls short.",
  path: "/methodology",
});

export default function MethodologyPage() {
  return (
    <LegalPage
      title="Methodology"
      intro="PitchEdge AI is a transparent statistical model, not a tipster. This page explains exactly what it does, the data it uses and its limits."
    >
      <LegalSection title="Data sources">
        <ul>
          <li><strong>football-data.org</strong> — fixtures, results, referees and league tables for the Premier League, La Liga, Bundesliga, Serie A and Ligue 1. Fixtures refresh roughly every 15 minutes and tables hourly.</li>
          <li><strong>API-Football</strong> (optional) — season-to-date player statistics (minutes, starts, goals, assists, shots on target, cards), refreshed at most every 12 hours, plus injuries and confirmed lineups for matches in the next three days, all cached to stay within the provider&apos;s daily quota.</li>
          <li>When a provider is not configured or unavailable, the site switches to a clearly labelled <strong>demo dataset</strong> so every page keeps working.</li>
        </ul>
      </LegalSection>

      <LegalSection title={`Match model (v${MODEL_VERSION})`}>
        <p>
          <strong>Scoreline model.</strong> When a league&apos;s season results are loaded, predictions come from a
          Dixon-Coles model. Each team has an attack and a defence strength (1.00 = league average), and each league
          has a home advantage. These are fitted to this season&apos;s results, with recent matches weighted more (a
          120-day half-life) and small samples pulled toward average. They give each side&apos;s expected goals and a
          probability for every scoreline from 0-0 to 10-10, corrected for the extra 0-0 and 1-1 draws a plain Poisson
          model misses. Win/draw/loss, over/under 2.5 and both-teams-to-score all come from that one distribution.
        </p>
        <p>
          <strong>Validation.</strong> The model is backtested walk-forward: each week of the season is predicted only
          from results before it, and scored by log-loss and Brier score (which reward honest probabilities, not just
          picking winners) against the previous model and naive base rates. Results are on the Analytics page.
        </p>
        <p>
          <strong>Live track record.</strong> Every live prediction is saved before kickoff and graded from the
          official 90-minute score, so the Analytics page shows how the model has actually done on matches it
          predicted in advance, compared with a naive home/draw/away split. Postponed and cancelled matches are left out.
        </p>
        <p>
          <strong>Expected goals and the market.</strong> For the eight main leagues we also read the free match
          files from Football-Data.co.uk: shot-based expected goals (xG) and bookmakers&apos; closing odds. Team
          strengths can be fitted on a blend of goals and xG (30%, 50% or 70% xG), which is less noisy than goals
          alone; the blend is used only if it lowers log-loss on the most recent matches that have xG. The closing
          odds, with the bookmaker margin removed, are never a model input: they are the benchmark the backtest is
          compared against on the Analytics page, because the closing market is the sharpest public forecast.
        </p>
        <p>
          <strong>Second opinion and weather.</strong> Next to our forecast, the match view shows ClubElo&apos;s
          independent probabilities (ClubElo rates clubs across all competitions and many seasons) and flags matches
          where the two differ by ten points or more. Within three days of kickoff it also shows the forecast weather
          at the stadium from Open-Meteo. Neither changes our probabilities; both are stored with each logged
          forecast so they can be evaluated on real results.
        </p>
        <p>
          <strong>Rest, Elo and calibration.</strong> Teams on fewer than four days&apos; rest can have their expected
          goals adjusted, and the forecast can be blended with an Elo rating model. Each of these, and an isotonic
          calibration, is switched on only if it lowers log-loss on the most recent 30% of backtest matches when chosen
          on the earlier 70%. What is currently in use is shown on the Analytics page.
        </p>
        <p>
          <strong>Team news.</strong> From three days before kickoff, the match view and Jackpot Analyzer list
          injuries and suspensions from API-Football and, about 30 minutes before kickoff, the confirmed lineups. This
          is shown for context only; the probabilities don&apos;t adjust for absences, because we don&apos;t have the
          player-level history needed to measure how much each absence is worth.
        </p>
        <p>
          <strong>Odds movement.</strong> In the Jackpot Analyzer, when the live bookmaker consensus has moved by five
          points or more since we first saw a match, the leg is marked &quot;MOVED&quot;. This is a prompt to check team
          news; it does not change the probabilities or the pick.
        </p>
        <p>
          <strong>Fallback ratings model.</strong> Leagues whose results aren&apos;t loaded yet, demo data and teams with
          very few games use the earlier ratings model. Each team gets a rating from its points per game, goal difference per game and recent form relative to its
          season average. The home-minus-away rating difference, plus a home-advantage term, is converted into win,
          draw and loss probabilities with logistic curves, then shrunk 15% toward long-run league averages
          (45% home / 27% draw / 28% away) to avoid overconfidence. Probabilities are rounded so they always sum to 100%.
        </p>
        <p>
          <strong>Confidence</strong> (10–90) measures how decisive the split is, discounted when teams have played
          few games or a table is missing. <strong>Tiers</strong> group fixtures by that signal: Strong signal, Lean,
          Volatile and No edge. <strong>Fair odds</strong> are simply 100 ÷ the model probability — a price is only
          interesting if it is higher than the fair odds.
        </p>
      </LegalSection>

      <LegalSection title="Player props">
        <ul>
          <li>Each player&apos;s per-90 rates are blended with a positional baseline (worth four full matches) so small samples don&apos;t produce extreme numbers.</li>
          <li>Expected minutes come from average minutes per appearance, discounted for players who don&apos;t start regularly.</li>
          <li>Rates are scaled by the team&apos;s expected goals in that fixture relative to its season average, and card rates by the referee&apos;s average where known.</li>
          <li>&ldquo;At least one&rdquo; probabilities use a Poisson model: P = 1 − e<sup>−λ</sup>, capped at 80% (95% for shots on target). Regular penalty takers receive a small boost.</li>
          <li>Lineups, injuries, suspensions and tactical changes are <strong>not</strong> known in advance — always check team news.</li>
        </ul>
      </LegalSection>

      <LegalSection title="Betslips">
        <ul>
          <li>Every fixture is priced across 1X2, double chance (1X / X2), draw no bet, over 1.5 and under 3.5 goals. Totals use a Poisson model on the match&apos;s expected goals.</li>
          <li>Each fixture contributes at most one leg: its best market by probability, weighted by model confidence and data quality, with a minimum fair price (1.20 daily, 1.10 weekly) so slips aren&apos;t padded with near-certainties.</li>
          <li>The <strong>Daily Top-5</strong> uses today&apos;s fixtures (UTC), topped up from the next 48 hours if needed. The <strong>Safe Weekly</strong> slip takes only legs that are at least 70% to not lose, favouring home favourites, double-chance cover and tight defences.</li>
          <li>Combined probability is the chance that no leg loses, assuming independent matches. Slips are frozen for the UTC day and ISO week, so every visitor sees the same selections.</li>
        </ul>
      </LegalSection>

      <LegalSection title="Jackpot analyzer">
        <ul>
          <li>Every match gets exactly one pick: <strong>1</strong> (home win), <strong>X</strong> (draw) or <strong>2</strong> (away win). There are no double-chance or full covers. The pick is normally the outcome with the highest blended probability, with two rules applied as if real money were on the ticket: a heavy market favourite (60%+ implied) is never opposed without verified team news, and tight, low-scoring games with a draw of 28%+ (within 3 points of the top outcome) are picked as a draw rather than defaulting to the home side.</li>
          <li>Live 1X2 odds come from The Odds API for top leagues and lower divisions (Championship, League One and Two, Segunda División, Belgian First Division and others when active). Each bookmaker&apos;s prices are converted to probabilities (1/odds, normalised to remove the margin) and averaged, then blended 60/40 with the team model when three or more bookmakers price the game. Odds are cached for 45 minutes.</li>
          <li>Team data comes from football-data.org league tables (top five leagues plus Eredivisie, Primeira Liga, Championship and Brasileirão) and, for any other league (lower divisions, Romania, Belgium, the French National and more), from API-Football: league position, points per game, goals scored and conceded, home-only and away-only records, last-5 form and up to 10 head-to-head meetings.</li>
          <li>Probabilities use the same rating curve as the match model, with venue records weighted 35% when a team has played at least 4 home (or away) games, head-to-head blended in at up to 15%, ratings from different leagues shrunk by 30%, and 30% of the split from a Poisson scoreline model on goals scored and conceded. Pasted odds take priority over live odds and are blended 50/50 with the model.</li>
          <li>Confidence (1–100) combines how far the pick is ahead of the other two outcomes with the quality of the data behind it. When neither team nor any odds can be found, the leg is shown as <strong>not priced</strong> (LOW DATA) with the reason — no generic numbers are presented as analysis.</li>
          <li><strong>ANCHOR</strong>: pick ≥ 60% with solid data. <strong>DRAW WATCH</strong>: draw ≥ 29%, or evenly matched sides. <strong>UPSET ALERT</strong>: favourite under 50% with an underdog ≥ 27%, or model and market disagree. The tool also shows the chance of N, N−1, N−2 and N−3 correct.</li>
        </ul>
      </LegalSection>

      <LegalSection title="Track record">
        <p>
          Picks are tracked at a flat one-unit stake at the model&apos;s fair odds and settled after the match from the
          official 90-minute score published by football-data.org (cancelled matches, and matches postponed for more
          than 48 hours, are void). The ledger is public and read-only; only the site operator can add or settle
          entries. Small samples are noisy: judge the model over hundreds of picks, not a weekend.
        </p>
        <p>
          Every live Daily Top-5 and Safe Weekly slip is archived exactly as published and graded the same way, so the
          Recent Graded Slips section on the Betslips page shows losing slips as well as winning ones.
        </p>
      </LegalSection>

      <LegalSection title="Known limitations">
        <ul>
          <li>Expected goals come from Football-Data.co.uk and cover the eight main leagues from the 2026/27 season only; other competitions use goals alone. Injuries and lineups are shown but not modelled.</li>
          <li>On the backtest, bookmakers&apos; closing odds are still more accurate than the model. Treat a big gap between our probability and the market as a prompt to check the news, not as an edge.</li>
          <li>Cup and European fixtures are not modelled; early-season ratings rest on few games.</li>
          <li>Outputs are estimates for information and education. They are not betting or financial advice.</li>
        </ul>
      </LegalSection>
    </LegalPage>
  );
}
