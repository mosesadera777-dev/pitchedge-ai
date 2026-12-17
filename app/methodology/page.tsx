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

      <LegalSection title="Track record">
        <p>
          Picks are tracked at a flat one-unit stake at the model&apos;s fair odds and settled after the match. The
          ledger is public and read-only; only the site operator can add or settle entries. Small samples are noisy:
          judge the model over hundreds of picks, not a weekend.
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
