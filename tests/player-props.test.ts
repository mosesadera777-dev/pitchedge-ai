import { describe, expect, it } from "vitest";
import { getDemoMatches } from "@/src/lib/demo-data";
import {
  atLeastOne,
  demoStatsByLeague,
  expectedMinutes,
  normalizePosition,
  normalizeTeamName,
  projectFixtures,
  projectPlayer,
  shrunkPer90,
  teamNamesMatch,
} from "@/src/lib/player-props";
import type { FootballMatch, PlayerSeasonStats } from "@/src/types/football";

const striker: PlayerSeasonStats = {
  id: "af-1",
  name: "Test Striker",
  teamName: "Manchester City",
  position: "Attacker",
  appearances: 20,
  starts: 19,
  minutes: 1700,
  goals: 16,
  assists: 4,
  shotsOnTarget: 40,
  yellowCards: 2,
  redCards: 0,
  rating: 7.5,
  penaltyTaker: true,
};

const ctx = { teamExpectedGoals: 1.8, teamSeasonGoalsPerGame: 1.8, refereeAvgCards: null };

describe("projection maths", () => {
  it("shrinks small samples toward the positional prior", () => {
    // One goal in 90 minutes is not a 1.0 goals/90 player.
    expect(shrunkPer90(1, 90, 0.3)).toBeCloseTo((1 + 1.2) / 5, 6);
    expect(shrunkPer90(1, 90, 0.3)).toBeLessThan(0.5);
    // Large samples converge on the observed rate.
    expect(shrunkPer90(100, 9000, 0.3)).toBeCloseTo(1, 1);
    expect(shrunkPer90(0, 0, 0.3)).toBeCloseTo(0.3, 6);
  });

  it("uses a Poisson at-least-one probability", () => {
    expect(atLeastOne(0)).toBe(0);
    expect(atLeastOne(-1)).toBe(0);
    expect(atLeastOne(Number.NaN)).toBe(0);
    expect(atLeastOne(1)).toBeCloseTo(1 - Math.exp(-1), 10);
  });

  it("derives expected minutes from usage and rotation risk", () => {
    expect(expectedMinutes({ appearances: 0, starts: 0, minutes: 0 })).toBe(0);
    const starter = expectedMinutes({ appearances: 20, starts: 20, minutes: 1800 });
    const sub = expectedMinutes({ appearances: 20, starts: 2, minutes: 500 });
    expect(starter).toBe(86);
    expect(sub).toBeLessThan(25);
  });

  it("produces bounded, sensible numbers for an elite striker", () => {
    const p = projectPlayer(striker, ctx);
    expect(p.anytimeGoal).toBeGreaterThan(0.45);
    expect(p.anytimeGoal).toBeLessThanOrEqual(0.8);
    expect(p.shotOnTarget).toBeGreaterThan(p.anytimeGoal);
    expect(p.shotOnTarget).toBeLessThanOrEqual(0.95);
    expect(p.card).toBeLessThan(0.2);
    expect(p.assist).toBeGreaterThan(0);
  });

  it("scales with the fixture: better attacking matchups and stricter referees raise probabilities", () => {
    const base = projectPlayer(striker, ctx);
    const easier = projectPlayer(striker, { ...ctx, teamExpectedGoals: 2.4 });
    const harder = projectPlayer(striker, { ...ctx, teamExpectedGoals: 1.1 });
    expect(easier.anytimeGoal).toBeGreaterThan(base.anytimeGoal);
    expect(harder.anytimeGoal).toBeLessThan(base.anytimeGoal);
    const strict = projectPlayer(striker, { ...ctx, refereeAvgCards: 6 });
    expect(strict.card).toBeGreaterThan(base.card);
  });

  it("caps probabilities for extreme inputs", () => {
    const freak = projectPlayer({ ...striker, goals: 80, minutes: 900, appearances: 10, starts: 10 }, { ...ctx, teamExpectedGoals: 5 });
    expect(freak.anytimeGoal).toBeLessThanOrEqual(0.8);
  });

  it("projects goalkeepers to (almost) never score", () => {
    const gk = projectPlayer({ ...striker, position: "Goalkeeper", goals: 0, shotsOnTarget: 0, penaltyTaker: false }, ctx);
    expect(gk.anytimeGoal).toBeLessThan(0.01);
  });

  it("approximates shots on target when the provider omits them", () => {
    const p = projectPlayer({ ...striker, shotsOnTarget: null }, ctx);
    expect(p.shotsOnTargetExpected).toBeGreaterThan(0);
  });

  it("normalises provider positions", () => {
    expect(normalizePosition("Goalkeeper")).toBe("Goalkeeper");
    expect(normalizePosition("Defender")).toBe("Defender");
    expect(normalizePosition("Midfielder")).toBe("Midfielder");
    expect(normalizePosition("Attacker")).toBe("Attacker");
    expect(normalizePosition(null)).toBe("Attacker");
  });
});

describe("team-name matching across providers", () => {
  it.each([
    ["Manchester City FC", "Manchester City"],
    ["Brighton & Hove Albion FC", "Brighton"],
    ["Wolverhampton Wanderers FC", "Wolves"],
    ["FC Internazionale Milano", "Inter"],
    ["Club Atlético de Madrid", "Atletico Madrid"],
    ["Bayer 04 Leverkusen", "Bayer Leverkusen"],
    ["Paris Saint-Germain FC", "Paris Saint Germain"],
    ["Olympique Lyonnais", "Lyon"],
    ["1. FC Union Berlin", "Union Berlin"],
    ["Borussia Mönchengladbach", "Borussia Monchengladbach"],
  ])("matches %s ↔ %s", (a, b) => {
    expect(teamNamesMatch(a, b)).toBe(true);
  });

  it.each([
    ["Manchester City FC", "Manchester United"],
    ["Real Madrid CF", "Real Betis"],
    ["AC Milan", "Inter"],
    ["Inter", ""],
  ])("does not match %s ↔ %s", (a, b) => {
    expect(teamNamesMatch(a, b)).toBe(false);
  });

  it("strips accents, punctuation and club suffixes", () => {
    expect(normalizeTeamName("Club Atlético de Madrid")).toBe("atletico madrid");
  });
});

describe("fixture projections", () => {
  const matches = getDemoMatches(new Date("2026-12-17T10:00:00Z"));
  const players = projectFixtures(matches, demoStatsByLeague(matches));

  it("projects both teams of every scheduled fixture", () => {
    for (const m of matches) {
      const forMatch = players.filter((p) => p.matchId === m.id);
      expect(forMatch.some((p) => p.isHome)).toBe(true);
      expect(forMatch.some((p) => !p.isHome)).toBe(true);
    }
  });

  it("returns whole-number percentages in range with unique keys", () => {
    const keys = new Set<string>();
    for (const p of players) {
      for (const v of [p.anytimeGoal, p.assist, p.card, p.shotOnTarget]) {
        expect(Number.isInteger(v)).toBe(true);
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThanOrEqual(95);
      }
      expect(keys.has(p.key)).toBe(false);
      keys.add(p.key);
    }
  });

  it("never uses real player names in demo data", () => {
    for (const p of players) expect(p.name).toMatch(/^[A-Z0-9]{2,4} (Striker|Winger|Attacking Mid|Holding Mid|Centre-Back|Full-Back)$/);
  });

  it("skips finished fixtures, unknown leagues and players with too few minutes", () => {
    const m: FootballMatch = { ...matches[0], status: "finished" };
    expect(projectFixtures([m], demoStatsByLeague([matches[0]]))).toHaveLength(0);
    expect(projectFixtures([matches[0]], new Map())).toHaveLength(0);
    const tiny = new Map([[matches[0].leagueCode, [{ ...striker, teamName: matches[0].homeTeam, minutes: 100 }]]]);
    expect(projectFixtures([matches[0]], tiny)).toHaveLength(0);
  });

  it("matches live player stats to fixtures by full club name", () => {
    const m: FootballMatch = { ...matches[0], homeTeam: "Man City", homeTeamFull: "Manchester City FC", leagueCode: "PL" };
    const out = projectFixtures([m], new Map([["PL", [striker]]]));
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ name: "Test Striker", isHome: true, team: "Man City", opponent: m.awayTeam });
    expect(out[0].notes).toContain("Takes penalties");
  });
});
