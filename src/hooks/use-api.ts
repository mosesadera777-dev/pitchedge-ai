"use client";

import useSWR from "swr";
import { useDataMode } from "./use-preferences";
import type { MatchesResponse, SavedPrediction, StandingsResponse } from "../types/football";
import type { TrackRecord } from "../lib/track-record";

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
  services: { footballData: boolean; database: boolean };
}

export function useHealth() {
  return useSWR<HealthResponse>("/api/health", fetchJson, { revalidateOnFocus: false });
}
