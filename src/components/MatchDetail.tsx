"use client";

import { useEffect, useId, useRef, useState } from "react";
import { CloudSun, Minus, TrendingUp, X } from "lucide-react";
import { usePlayers, useTeamNews } from "../hooks/use-api";
import type { SideNews, TeamNews } from "../lib/team-news";
import { CATEGORY_META } from "../lib/categories";
import { formatKickoff } from "../lib/format";
import type { FootballMatch, KeyFactor, TeamStrength } from "../types/football";
import EvEdgeCalculator from "./EvEdgeCalculator";
import FormBadges from "./FormBadges";
import ProbabilityBar from "./ProbabilityBar";
import SavePickButton from "./SavePickButton";
import { InlineDisclaimer } from "./ui/Disclaimer";

const TRACKED_STAKE_UNITS = 1;

/** Top projected scorers and card candidates for this fixture, from /api/players. */
function MatchPlayerProps({ match }: { match: FootballMatch }) {
  const { data } = usePlayers();
  const players = (data?.players ?? []).filter((p) => p.matchId === match.id);
  if (players.length === 0) return null;
  const scorers = [...players].sort((a, b) => b.anytimeGoal - a.anytimeGoal).slice(0, 3);
  const carded = [...players].sort((a, b) => b.card - a.card).slice(0, 2);
  const rows = [
    ...scorers.map((p) => ({ p, kind: "Goal" as const, value: p.anytimeGoal })),
    ...carded.map((p) => ({ p, kind: "Card" as const, value: p.card })),
  ];
  return (
    <Section title="Player props">
      <div className="grid gap-2 sm:grid-cols-2">
        {rows.map(({ p, kind, value }) => (
          <div key={`${kind}-${p.key}`} className="rounded-lg bg-slate-900/60 px-3 py-2 text-xs">
            <div className="flex justify-between gap-2 font-medium text-slate-100">
              <span className="truncate">{p.name} <span className="text-slate-500">({p.teamCode})</span></span>
              <span className={`shrink-0 tabular-nums ${kind === "Goal" ? "text-emerald-300" : "text-amber-300"}`}>
                {kind} {value}%
              </span>
            </div>
            <p className="mt-0.5 text-[11px] text-slate-400">
              {p.position} · ~{p.expectedMinutes} min · {p.shotsOnTargetExpected.toFixed(1)} SoT exp.
            </p>
          </div>
        ))}
      </div>
      {data?.source !== "live" && (
        <p className="text-[11px] text-slate-500">Demo squads — synthetic role players, not real names.</p>
      )}
    </Section>
  );
}

const NEWS_HORIZON_MS = 3 * 86_400_000;

function NewsSide({ side }: { side: SideNews }) {
  return (
    <div className="space-y-1.5 rounded-lg bg-slate-950/60 px-3 py-2.5">
      <div className="text-xs font-semibold text-slate-200">{side.team}</div>
      {side.absences.length === 0 ? (
        <p className="text-[11px] text-slate-500">No injuries or suspensions listed.</p>
      ) : (
        <ul className="space-y-0.5 text-[11px] text-slate-300">
          {side.absences.map((a) => (
            <li key={`${a.playerId ?? a.name}`}>
              <span className={a.status === "out" ? "text-rose-300" : "text-amber-300"}>{a.status === "out" ? "Out" : "Doubtful"}</span> · {a.name}
              {a.goals || a.assists ? <span className="text-slate-500"> ({a.goals ?? 0}G {a.assists ?? 0}A)</span> : null}
              <span className="text-slate-500"> — {a.reason}</span>
            </li>
          ))}
        </ul>
      )}
      {side.lineup && (
        <p className="text-[11px] leading-relaxed text-slate-400">
          <span className="text-emerald-300">Confirmed XI</span>
          {side.lineup.formation ? ` (${side.lineup.formation})` : ""}: {side.lineup.startXI.map((p) => p.name).join(", ")}
        </p>
      )}
    </div>
  );
}

/** ClubElo's independent forecast, with a note when it disagrees by 10+ points. */
function ClubEloLine({ match }: { match: FootballMatch }) {
  const c = match.clubElo!;
  const pct = (v: number) => Math.round(v * 100);
  const ours = { home: match.homeProbability, draw: match.drawProbability, away: match.awayProbability };
  const gaps = (["home", "draw", "away"] as const).map((k) => ({ k, d: pct(c[k]) - ours[k] }));
  const big = gaps.reduce((a, b) => (Math.abs(b.d) > Math.abs(a.d) ? b : a));
  const label = { home: match.homeTeam, draw: "the draw", away: match.awayTeam }[big.k];
  return (
    <p className="text-[11px] text-slate-400">
      <span className="text-slate-500">Second opinion — ClubElo:</span> {match.homeTeam} {pct(c.home)}% · Draw {pct(c.draw)}% · {match.awayTeam}{" "}
      {pct(c.away)}%
      {Math.abs(big.d) >= 10 ? (
        <span className="text-amber-300/90">
          {" "}
          ({big.d > 0 ? "higher" : "lower"} on {label} by {Math.abs(big.d)} points — worth checking team news)
        </span>
      ) : null}
    </p>
  );
}

function WeatherLine({ news }: { news: TeamNews }) {
  const w = news.weather;
  if (!w) return null;
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg bg-slate-950/60 px-3 py-2 text-xs text-slate-300 ring-1 ring-slate-800">
      <CloudSun size={14} className="text-sky-300" aria-hidden />
      <span>
        Kickoff weather{news.venue ? ` in ${news.venue.city}` : ""}: <strong className="text-white">{w.summary}</strong>, {w.tempC}°C, wind{" "}
        {w.windKmh} km/h{w.precipProbability !== null ? `, ${w.precipProbability}% chance of rain` : ""}
      </span>
      {w.flags.map((f) => (
        <span key={f} className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-amber-300">
          {f}
        </span>
      ))}
    </div>
  );
}

function TeamNewsSection({ match }: { match: FootballMatch }) {
  const [openedAt] = useState(() => Date.now());
  const enabled = match.id.startsWith("fd-") && match.status !== "finished" && Date.parse(match.kickoff) - openedAt <= NEWS_HORIZON_MS;
  const { data, isLoading } = useTeamNews(match.id, enabled);
  if (!enabled) return null;
  return (
    <Section title="Team news">
      {isLoading && !data ? (
        <p className="text-[11px] text-slate-500">Checking injuries and lineups…</p>
      ) : !data || data.status !== "ok" ? (
        <p className="text-[11px] text-slate-500">Team news unavailable{data?.status === "unavailable" ? `: ${data.reason}` : ""}.</p>
      ) : (
        <>
          <WeatherLine news={data.news} />
          <div className="grid gap-2 sm:grid-cols-2">
            <NewsSide side={data.news.home} />
            <NewsSide side={data.news.away} />
          </div>
          <p className="text-[11px] text-slate-500">
            From API-Football{data.news.lineupsConfirmed ? "" : "; lineups appear about 30 minutes before kickoff"}
            {data.news.weather ? "; weather from Open-Meteo" : ""}. Shown for context — the probabilities above don&apos;t adjust for
            absences or weather.
          </p>
        </>
      )}
    </Section>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-3">
      <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">{title}</h3>
      {children}
    </section>
  );
}

function FactorRow({ factor, home, away }: { factor: KeyFactor; home: string; away: string }) {
  const tone =
    factor.favours === "home"
      ? "text-emerald-300 bg-emerald-500/10"
      : factor.favours === "away"
      ? "text-sky-300 bg-sky-500/10"
      : "text-slate-400 bg-slate-500/10";
  const who = factor.favours === "home" ? home : factor.favours === "away" ? away : "Neutral";
  return (
    <li className="flex items-start justify-between gap-3 rounded-lg bg-slate-950/60 px-3 py-2.5">
      <div className="min-w-0">
        <div className="text-xs font-medium text-slate-200">{factor.label}</div>
        <div className="text-[11px] text-slate-400">{factor.detail}</div>
      </div>
      <span className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold ${tone}`}>
        {factor.favours === "neutral" ? <Minus size={10} /> : <TrendingUp size={10} />}
        {who}
      </span>
    </li>
  );
}

function ComparisonTable({ home, away, homeName, awayName }: {
  home: TeamStrength; away: TeamStrength; homeName: string; awayName: string;
}) {
  const rows: Array<[string, string, string]> = [
    ["League position", `#${home.position}`, `#${away.position}`],
    ["Points / game", home.ppg.toFixed(2), away.ppg.toFixed(2)],
    ["Goals scored / game", home.gfPerGame.toFixed(2), away.gfPerGame.toFixed(2)],
    ["Goals conceded / game", home.gaPerGame.toFixed(2), away.gaPerGame.toFixed(2)],
    ["Matches played", String(home.played), String(away.played)],
  ];
  return (
    <div className="overflow-hidden rounded-lg border border-slate-800">
      <table className="w-full text-xs">
        <thead className="bg-slate-950/60 text-[11px] text-slate-400">
          <tr>
            <th className="px-3 py-2 text-left font-medium">Season trend</th>
            <th className="px-3 py-2 text-right font-semibold text-emerald-300">{homeName}</th>
            <th className="px-3 py-2 text-right font-semibold text-sky-300">{awayName}</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-800/70 tabular-nums">
          {rows.map(([label, h, a]) => (
            <tr key={label}>
              <td className="px-3 py-2 text-slate-400">{label}</td>
              <td className="px-3 py-2 text-right text-slate-100">{h}</td>
              <td className="px-3 py-2 text-right text-slate-100">{a}</td>
            </tr>
          ))}
          <tr>
            <td className="px-3 py-2 text-slate-400">Last 5</td>
            <td className="px-3 py-2 text-right"><FormBadges form={home.form} /></td>
            <td className="px-3 py-2 text-right"><FormBadges form={away.form} /></td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}

export default function MatchDetail({ match, onClose }: { match: FootballMatch; onClose: () => void }) {
  const closeRef = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const meta = CATEGORY_META[match.category];
  const { day, time } = formatKickoff(match.kickoff);

  useEffect(() => {
    const previouslyFocused = document.activeElement as HTMLElement | null;
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = "";
      previouslyFocused?.focus();
    };
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <div aria-hidden onClick={onClose} className="absolute inset-0 bg-black/60 backdrop-blur-sm" />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="relative flex h-full w-full max-w-xl flex-col overflow-hidden border-l border-slate-800 bg-slate-950 shadow-2xl"
      >
        <div className="flex items-start justify-between gap-3 border-b border-slate-800 px-5 py-4">
          <div className="min-w-0">
            <div className="text-[11px] text-slate-400">
              {match.league} · {day} · {time}
            </div>
            <h2 id={titleId} className="mt-1 truncate text-lg font-semibold text-white">
              {match.homeTeam} <span className="text-slate-500">vs</span> {match.awayTeam}
            </h2>
          </div>
          <button
            ref={closeRef}
            type="button"
            onClick={onClose}
            aria-label="Close prediction breakdown"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
          >
            <X size={18} />
          </button>
        </div>

        <div className="flex-1 space-y-7 overflow-y-auto px-5 py-5">
          <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ring-1 ring-inset ${meta.badge}`}>
                {meta.label}
              </span>
              <span className="text-[11px] text-slate-500">{meta.description}</span>
            </div>
            <div className="mt-4 grid grid-cols-3 gap-3 text-center">
              <div>
                <div className="text-[10px] uppercase tracking-wider text-slate-500">Pick</div>
                <div className={`mt-0.5 text-sm font-semibold ${match.category === "avoid" ? "text-slate-400" : "text-emerald-300"}`}>
                  {match.recommendedPick}
                </div>
              </div>
              <div>
                <div className="text-[10px] uppercase tracking-wider text-slate-500">Probability</div>
                <div className="mt-0.5 text-sm font-semibold tabular-nums text-white">{match.pickProbability}%</div>
              </div>
              <div>
                <div className="text-[10px] uppercase tracking-wider text-slate-500">Confidence</div>
                <div className="mt-0.5 text-sm font-semibold tabular-nums text-white">{match.confidence}%</div>
              </div>
            </div>
            {match.avoidReason && (
              <p className="mt-3 rounded-lg bg-rose-500/10 px-3 py-2 text-xs text-rose-200">{match.avoidReason}</p>
            )}
          </div>

          <Section title="Outcome probabilities">
            <ProbabilityBar match={match} size="lg" />
            <div className="grid grid-cols-2 gap-2 text-xs">
              <div className="rounded-lg bg-slate-900/60 px-3 py-2">
                <span className="text-slate-500">Expected goals (total) </span>
                <span className="font-semibold tabular-nums text-white">{match.expectedGoals.toFixed(1)}</span>
              </div>
              <div className="rounded-lg bg-slate-900/60 px-3 py-2">
                <span className="text-slate-500">Fair odds (pick) </span>
                <span className="font-semibold tabular-nums text-white">{match.fairOdds.toFixed(2)}</span>
              </div>
            </div>
            {match.scoreline && (
              <div className="space-y-1.5 text-xs">
                <div className="grid grid-cols-3 gap-2">
                  <div className="rounded-lg bg-slate-900/60 px-3 py-2">
                    <div className="text-[10px] uppercase tracking-wider text-slate-500">Exp. goals (H–A)</div>
                    <div className="font-semibold tabular-nums text-white">
                      {match.scoreline.homeGoals.toFixed(2)} – {match.scoreline.awayGoals.toFixed(2)}
                    </div>
                  </div>
                  <div className="rounded-lg bg-slate-900/60 px-3 py-2">
                    <div className="text-[10px] uppercase tracking-wider text-slate-500">Over 2.5</div>
                    <div className="font-semibold tabular-nums text-white">{match.scoreline.over25}%</div>
                  </div>
                  <div className="rounded-lg bg-slate-900/60 px-3 py-2">
                    <div className="text-[10px] uppercase tracking-wider text-slate-500">Both score</div>
                    <div className="font-semibold tabular-nums text-white">{match.scoreline.btts}%</div>
                  </div>
                </div>
                <p className="text-[11px] text-slate-400">
                  Likeliest scores:{" "}
                  {match.scoreline.topScores.map((t) => (
                    <span key={t.score} className="mr-2 tabular-nums">
                      <strong className="text-slate-200">{t.score}</strong> {t.probability}%
                    </span>
                  ))}
                </p>
                <p className="text-[10px] text-slate-500">
                  Dixon-Coles scoreline model fitted on this season&apos;s results
                  {match.features?.xgWeight
                    ? ` (strengths from ${Math.round((1 - match.features.xgWeight) * 100)}% goals / ${Math.round(match.features.xgWeight * 100)}% expected goals, Football-Data.co.uk)`
                    : " (goals only)"}
                  {match.features?.eloWeight ? `, blended ${Math.round(match.features.eloWeight * 100)}% with Elo` : ""}
                  {match.scoreline.calibrated ? ", calibrated on its own backtest" : ""}.
                </p>
              </div>
            )}
            {match.clubElo && <ClubEloLine match={match} />}
            {match.dataQuality === "partial" && (
              <p className="text-[11px] text-amber-300/90">
                Partial data: one or both teams have no current league table, so this estimate leans on league averages.
              </p>
            )}
          </Section>

          {match.reasons && match.reasons.length > 0 && (
            <Section title="Why this pick">
              <ul className="space-y-1 text-xs leading-relaxed text-slate-300">
                {match.reasons.map((r) => (
                  <li key={r}>• {r}</li>
                ))}
              </ul>
            </Section>
          )}

          <TeamNewsSection match={match} />

          <Section title="Key factors">
            <ul className="space-y-1.5">
              {match.keyFactors.map((f) => (
                <FactorRow key={f.label} factor={f} home={match.homeTeam} away={match.awayTeam} />
              ))}
            </ul>
            <p className="text-xs leading-relaxed text-slate-400">{match.tacticalEdge}</p>
          </Section>

          {match.homeStrength && match.awayStrength && (
            <Section title="Historical trends">
              <ComparisonTable
                home={match.homeStrength}
                away={match.awayStrength}
                homeName={match.homeCode}
                awayName={match.awayCode}
              />
            </Section>
          )}

          <MatchPlayerProps match={match} />

          <Section title="Match officials">
            <p className="text-xs text-slate-300">
              Referee: <span className="font-medium text-white">{match.refereeName}</span>
              {match.refereeAvgCards !== null && (
                <span className="text-slate-400"> · avg {match.refereeAvgCards} cards / game</span>
              )}
            </p>
          </Section>

          <Section title="Value check">
            <EvEdgeCalculator match={match} />
          </Section>

          <InlineDisclaimer />
        </div>

        <div className="border-t border-slate-800 bg-slate-950 px-5 py-4">
          <SavePickButton match={match} odds={match.fairOdds} stakeUnits={TRACKED_STAKE_UNITS} />
          <p className="mt-2 text-center text-[10px] text-slate-500">
            Tracked at a flat {TRACKED_STAKE_UNITS}u stake at fair odds to measure model accuracy.
          </p>
        </div>
      </div>
    </div>
  );
}
