"use client";

import Link from "next/link";
import { useLiveTrackRecord, useSlipArchive } from "../hooks/use-api";
import HistoryLedger from "./HistoryLedger";
import LiveTrackRecord from "./LiveTrackRecord";
import SlipArchive from "./SlipArchive";
import StatsCard from "./StatsCard";
import CountUp from "./motion/CountUp";
import Reveal from "./motion/Reveal";
import SplitHeading from "./motion/SplitHeading";

const pct = (v: number | null | undefined) => (v === null || v === undefined || !Number.isFinite(v) ? "–" : `${Math.round(v * 100)}%`);
/** Animated percentage, or a dash when unknown. */
const pctUp = (v: number | null | undefined) => (v === null || v === undefined || !Number.isFinite(v) ? "–" : <CountUp value={Math.round(v * 100)} suffix="%" />);

/** Headline numbers from the automatic forecast log and the slip archive. */
function Summary() {
  const live = useLiveTrackRecord();
  const archive = useSlipArchive();
  const r = live.data;
  const s = archive.data?.summary;
  const slipsSettled = (s?.daily.settledSlips ?? 0) + (s?.weekly.settledSlips ?? 0);
  const slipsWon = (s?.daily.slipsWon ?? 0) + (s?.weekly.slipsWon ?? 0);
  const legsGraded = (s?.daily.legsGraded ?? 0) + (s?.weekly.legsGraded ?? 0);
  const legsWon = (s?.daily.legsWon ?? 0) + (s?.weekly.legsWon ?? 0);
  const loading = (live.isLoading && !r) || (archive.isLoading && !archive.data);
  const edge = r?.overall && r.baseRate ? r.baseRate.logLoss - r.overall.logLoss : null;

  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      <StatsCard loading={loading} title="Matches graded" value={<CountUp value={r?.graded ?? 0} />} description={r?.pending ? `${r.pending} waiting for results` : "Forecasts logged before kickoff"} />
      <StatsCard loading={loading} title="Favourite won" value={pctUp(r?.overall?.accuracy)} description={r?.baseRate ? `Home-win default: ${pct(r.baseRate.accuracy)}` : "Share of matches the favourite won"} />
      <StatsCard
        loading={loading}
        title="Log-loss"
        value={r?.overall ? <CountUp value={r.overall.logLoss} decimals={3} /> : "–"}
        description={edge === null ? "Lower is better" : `${edge >= 0 ? "Better" : "Worse"} than the naive split by ${Math.abs(edge).toFixed(3)}`}
      />
      <StatsCard
        loading={loading}
        title="Slip legs won"
        value={legsGraded ? pctUp(legsWon / legsGraded) : "–"}
        description={slipsSettled ? `${legsWon}/${legsGraded} legs · ${slipsWon}/${slipsSettled} slips won` : "No settled slips yet"}
      />
    </div>
  );
}

export default function TrackRecordView() {
  return (
    <Reveal className="space-y-6">
      <header className="space-y-2">
        <SplitHeading className="max-w-2xl text-[26px] font-semibold leading-[1.15] tracking-[-0.02em] text-white sm:text-[32px]">
          Every forecast, graded in public.
        </SplitHeading>
      <p className="max-w-3xl text-sm leading-relaxed text-slate-400">
        Each prediction is saved before kickoff and graded automatically from the official result, so nothing can be
        edited after the fact. Published slips are archived as shown and graded the same way. The walk-forward backtest
        and the comparison with bookmakers&apos; closing odds are on the{" "}
        <Link href="/analytics" className="text-slate-200 underline underline-offset-2 hover:text-white">Analytics</Link> page.
      </p>
      </header>
      <Summary />
      <div data-reveal><LiveTrackRecord /></div>
      <div data-reveal><SlipArchive /></div>
      <HistoryLedger hideWhenEmpty />
    </Reveal>
  );
}
