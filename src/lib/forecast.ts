/**
 * Production match forecast: Dixon-Coles (optionally short-rest adjusted), linearly
 * pooled with Elo, then calibrated — each step only as far as the backtest decision
 * adopted it. Pure, so the same function serves the API and the tests.
 */
import { expectedGoals, scorelineProbabilities, type DixonColesFit, type ScorelinePrediction } from "./dixon-coles";
import { ELO_HOME, ELO_INITIAL, eloProbs, type EloLink } from "./elo";
import { applyRest, isShortRest, type RestFactors } from "./match-context";
import { blend, calibrate, type ModelDecision, type Probs } from "./model-evaluation";

/** Everything the production forecast needs for one league, fitted as of today. */
export interface LeagueModel {
  fit: DixonColesFit;
  rest: RestFactors;
  elo: { ratings: Record<number, number>; link: EloLink };
}

export interface FixtureForecast {
  scoreline: ScorelinePrediction;
  /** Final 1X2 probabilities. */
  probs: Probs;
  eloDiff: number;
  restAdjusted: boolean;
  /** Extra plain-language reasons (rest, Elo) when they matter. */
  context: string[];
}

const days = (d: number) => `${Math.round(d)} day${Math.round(d) === 1 ? "" : "s"}`;

export function fixtureForecast(
  model: LeagueModel,
  decision: ModelDecision,
  homeId: number,
  awayId: number,
  rest: { home: number | null; away: number | null },
  names: { home: string; away: string }
): FixtureForecast | null {
  const xg = expectedGoals(model.fit, homeId, awayId);
  if (!xg) return null;
  const shortRest = isShortRest(rest.home) || isShortRest(rest.away);
  const restAdjusted = decision.rest.adopted && shortRest;
  const g = restAdjusted ? applyRest(xg, rest.home, rest.away, model.rest) : xg;
  const scoreline = scorelineProbabilities(g.home, g.away, model.fit.rho);

  const eloDiff = (model.elo.ratings[homeId] ?? ELO_INITIAL) + ELO_HOME - (model.elo.ratings[awayId] ?? ELO_INITIAL);
  const w = decision.elo.weight;
  let probs = w > 0 ? blend(scoreline.probs, eloProbs(eloDiff, model.elo.link), w) : scoreline.probs;
  const cal = decision.calibration.adopted ? decision.calibration.calibration : null;
  if (cal) probs = calibrate(probs, cal);

  const context: string[] = [];
  if (rest.home !== null && rest.away !== null && (isShortRest(rest.home) || isShortRest(rest.away)) && Math.abs(rest.home - rest.away) >= 1.5) {
    const tired = rest.home < rest.away ? names.home : names.away;
    context.push(
      `Rest: ${names.home} ${days(rest.home)} vs ${names.away} ${days(rest.away)}` +
        (restAdjusted ? ` — short-rest adjustment applied to ${tired}` : " — shown for context; the backtest did not adopt a rest adjustment")
    );
  }
  if (w > 0 && Math.abs(eloDiff - ELO_HOME) >= 50) {
    const stronger = eloDiff - ELO_HOME > 0 ? names.home : names.away;
    context.push(`Form rating (Elo): ${stronger} ${Math.round(Math.abs(eloDiff - ELO_HOME))} points stronger before home advantage; Elo is ${Math.round(w * 100)}% of the blend`);
  }
  return { scoreline, probs, eloDiff, restAdjusted, context };
}
