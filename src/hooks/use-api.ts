"use client";

import useSWR from "swr";
import { useDataMode } from "./use-preferences";
import type { MatchesResponse, PlayersResponse, SavedPrediction, StandingsResponse } from "../types/football";
import type { TrackRecord } from "../lib/track-record";
import type { SlipsResponse } from "../lib/slips";
import type { RecentSlipsResponse } from "../lib/settlement";
import type { NewsResult } from "../lib/team-news";
import type { ModelReport } from "../lib/model-service";
import type { LiveTrackRecord } from "../lib/forecast-log";

export class ApiError extends Error {
  constructor(message: string, readonly status: number, readonly body: unknown) {
    super(message);
  }
}

export async function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    /* non-JSON response */
  }
  if (!res.ok) {
    const message =
      (body as { error?: string } | null)?.error ?? `Request failed (${res.status})`;
    throw new ApiError(message, res.status, body);
  }
  return body as T;
}

const SWR_OPTS = { revalidateOnFocus: false, dedupingInterval: 60_000, errorRetryCount: 2 };

export function useMatches() {
  const [mode] = useDataMode();
  const key = mode === "demo" ? "/api/matches?demo=1" : "/api/matches";
  return useSWR<MatchesResponse>(key, fetchJson, { ...SWR_OPTS, refreshInterval: 5 * 60_000 });
}

export function usePlayers() {
  const [mode] = useDataMode();
  const key = mode === "demo" ? "/api/players?demo=1" : "/api/players";
  return useSWR<PlayersResponse>(key, fetchJson, { ...SWR_OPTS, refreshInterval: 15 * 60_000 });
}

export function useSlips() {
  const [mode] = useDataMode();
  const key = mode === "demo" ? "/api/slips?demo=1" : "/api/slips";
  return useSWR<SlipsResponse>(key, fetchJson, { ...SWR_OPTS, refreshInterval: 10 * 60_000 });
}

export const SLIP_ARCHIVE_KEY = "/api/slips/archive";

/** Past Daily / Weekly slips with graded legs. Only live slips are archived. */
export function useSlipArchive(enabled = true) {
  return useSWR<RecentSlipsResponse>(enabled ? SLIP_ARCHIVE_KEY : null, fetchJson, {
    ...SWR_OPTS,
    refreshInterval: 15 * 60_000,
  });
}

/** Walk-forward backtest of the scoreline model (live data only). */
export function useModelAccuracy() {
  return useSWR<ModelReport>("/api/model/accuracy", fetchJson, { ...SWR_OPTS, refreshInterval: 30 * 60_000 });
}

/** Team news for a live fixture; pass enabled=false to skip (demo, finished or far-off matches). */
export function useTeamNews(matchId: string, enabled: boolean) {
  return useSWR<NewsResult>(enabled ? `/api/matches/news?id=${encodeURIComponent(matchId)}` : null, fetchJson, {
    ...SWR_OPTS,
    refreshInterval: 5 * 60_000,
  });
}

export function useLiveTrackRecord() {
  return useSWR<LiveTrackRecord>("/api/model/track-record", fetchJson, { ...SWR_OPTS, refreshInterval: 15 * 60_000 });
}

export function useStandings(league: string) {
  const [mode] = useDataMode();
  const key = `/api/standings?league=${encodeURIComponent(league)}${mode === "demo" ? "&demo=1" : ""}`;
  return useSWR<StandingsResponse>(key, fetchJson, SWR_OPTS);
}

export interface HistoryResponse {
  configured: boolean;
  predictions: SavedPrediction[];
  stats: TrackRecord;
}

export const HISTORY_KEY = "/api/history";

export function useHistory() {
  return useSWR<HistoryResponse>(HISTORY_KEY, fetchJson, { revalidateOnFocus: true });
}

export interface HealthResponse {
  status: string;
  modelVersion: string;
  services: { footballData: boolean; database: boolean; apiFootball?: boolean };
}

export function useHealth() {
  return useSWR<HealthResponse>("/api/health", fetchJson, { revalidateOnFocus: false });
}

export interface SessionResponse {
  authenticated: boolean;
  authConfigured: boolean;
}

export const SESSION_KEY = "/api/auth/session";

export function useSession() {
  const { data, isLoading, mutate } = useSWR<SessionResponse>(SESSION_KEY, fetchJson, {
    revalidateOnFocus: true,
    dedupingInterval: 10_000,
  });
  return {
    authenticated: data?.authenticated ?? false,
    authConfigured: data?.authConfigured ?? false,
    isLoading,
    mutate,
  };
}

/** Only allow same-site relative paths as post-login redirects (no open redirects). */
export function safeNextPath(raw: string | null | undefined): string {
  if (!raw || !raw.startsWith("/") || raw.startsWith("//") || raw.startsWith("/\\")) return "/history";
  return raw;
}
