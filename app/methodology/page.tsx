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
          <li><strong>API-Football</strong> (optional) — season-to-date player statistics (minutes, starts, goals, assists, shots on target, cards). Refreshed at most every 12 hours to stay within the provider&apos;s daily quota.</li>
          <li>When a provider is not configured or unavailable, the site switches to a clearly labelled <strong>demo dataset</strong> so every page keeps working.</li>
        </ul>
      </LegalSection>

      <LegalSection title={`Match model (v${MODEL_VERSION})`}>
        <p>
          Each team gets a rating from its points per game, goal difference per game and recent form relative to its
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
          <li>Every match gets exactly one pick: <strong>1</strong> (home win), <strong>X</strong> (draw) or <strong>2</strong> (away win). For independent matches, picking each leg&apos;s most likely outcome maximises the chance of the whole ticket landing, so the pick is always the outcome with the highest probability — there are no double-chance or full covers.</li>
          <li>Team data comes from football-data.org league tables (top five leagues plus Eredivisie, Primeira Liga, Championship and Brasileirão) and, for any other league (lower divisions, Romania, Belgium, the French National and more), from API-Football: league position, points per game, goals scored and conceded, home-only and away-only records, last-5 form and up to 10 head-to-head meetings.</li>
          <li>Probabilities use the same rating curve as the match model, with venue records weighted 35% when a team has played at least 4 home (or away) games, head-to-head blended in at up to 15%, and ratings from different leagues shrunk by 30%. Pasted odds are de-margined and blended 50/50 with the model.</li>
          <li>Confidence (1–100) combines how far the pick is ahead of the other two outcomes with the quality of the data behind it. When a team can&apos;t be found anywhere, the leg is marked <strong>LOW DATA</strong> and the reason is shown — no generic numbers are presented as analysis.</li>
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
          <li>The model uses league-level statistics only — no expected-goals (xG) shot data, lineups, injuries or market prices.</li>
          <li>Cup and European fixtures are not modelled; early-season ratings rest on few games.</li>
          <li>Outputs are estimates for information and education. They are not betting or financial advice.</li>
        </ul>
      </LegalSection>
    </LegalPage>
  );
}
