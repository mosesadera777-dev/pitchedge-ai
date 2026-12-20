import { describe, expect, it } from "vitest";
import { fixtureForecast } from "@/src/lib/forecast";
import { NO_DECISION } from "@/src/lib/model-evaluation";
import { buildLeagueModel, isStoredLeagueModels } from "@/src/lib/model-report";

function season() {
  const results = [];
  let d = Date.UTC(2026, 7, 10);
  for (let r = 0; r < 17; r++) {
    for (let i = 0; i < 10; i++) {
      const h = ((i + r) % 20) + 1;
      const a = ((19 - i + r) % 20) + 1;
      if (h === a) continue;
      results.push({ id: results.length + 1, date: new Date(d).toISOString(), homeId: h, awayId: a, homeName: `T${h}`, awayName: `T${a}`, homeGoals: (h < a ? 2 : 0) + (r % 3 === 0 ? 1 : 0), awayGoals: h < a ? 0 : 1 });
    }
    d += 7 * 86_400_000;
  }
  return { results, now: new Date(d) };
}

describe("stored league models", () => {
  it("forecast the same after a JSON round trip (as stored in Postgres)", () => {
    const { results, now } = season();
    const model = buildLeagueModel(results, now, 0)!;
    expect(model).not.toBeNull();
    const stored = JSON.parse(JSON.stringify({ generatedAt: now.toISOString(), leagues: { PL: { results: results.length, lastDate: results.at(-1)!.date, model } } }));
    expect(isStoredLeagueModels(stored)).toBe(true);
    const names = { home: "T1", away: "T9" };
    const a = fixtureForecast(model, NO_DECISION, 1, 9, { home: 7, away: 7 }, names)!;
    const b = fixtureForecast(stored.leagues.PL.model, NO_DECISION, 1, 9, { home: 7, away: 7 }, names)!;
    expect(b.probs).toEqual(a.probs);
    expect(b.scoreline.homeGoals).toBe(a.scoreline.homeGoals);
  });

  it("rejects malformed stored models", () => {
    expect(isStoredLeagueModels({ generatedAt: "x", leagues: { PL: { results: 1, model: {} } } })).toBe(false);
    expect(isStoredLeagueModels(null)).toBe(false);
  });
});
