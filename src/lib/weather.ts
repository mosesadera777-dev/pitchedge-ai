/**
 * Kickoff weather from Open-Meteo (free, no key): the venue city is geocoded once (cached
 * for 30 days) and the hourly forecast for the kickoff hour is cached for an hour.
 * Shown for context only; weather is not a model input.
 */
import type { LayeredCache } from "./edge-cache";

export const GEOCODE_URL = "https://geocoding-api.open-meteo.com/v1/search";
export const FORECAST_URL = "https://api.open-meteo.com/v1/forecast";
const GEO_TTL = 30 * 86_400;
const GEO_MISS_TTL = 7 * 86_400;
const FORECAST_TTL = 3600;
const FORECAST_STALE = 6 * 3600;
const FAIL_KEY = "wx:fail:v1";
const FAIL_TTL = 15 * 60;
/** Open-Meteo forecasts reach 16 days, but kickoff-hour detail is only useful a few days out. */
export const WEATHER_HORIZON_MS = 5 * 86_400_000;

export interface KickoffWeather {
  /** Forecast hour used, ISO UTC. */
  time: string;
  tempC: number;
  precipMm: number;
  precipProbability: number | null;
  windKmh: number;
  gustKmh: number | null;
  code: number;
  summary: string;
  /** Conditions worth a mention, e.g. "Heavy rain", "Strong wind". */
  flags: string[];
}

export interface GeoPoint {
  lat: number;
  lon: number;
  name: string;
}

/** API-Football league countries → ISO 3166 codes (Open-Meteo's `country_code`). */
const COUNTRY_CODES: Record<string, string> = {
  England: "GB",
  Scotland: "GB",
  Wales: "GB",
  "Northern-Ireland": "GB",
  Spain: "ES",
  Germany: "DE",
  Italy: "IT",
  France: "FR",
  Netherlands: "NL",
  Portugal: "PT",
  Belgium: "BE",
  Brazil: "BR",
  Turkey: "TR",
  Greece: "GR",
  Austria: "AT",
  Switzerland: "CH",
  Denmark: "DK",
  Norway: "NO",
  Sweden: "SE",
  Poland: "PL",
  Romania: "RO",
  Ireland: "IE",
  USA: "US",
  Kenya: "KE",
};

export const countryCode = (country: string | undefined | null): string | null => (country ? (COUNTRY_CODES[country] ?? null) : null);

/** "Saint-Denis, Seine-Saint-Denis" → "Saint-Denis"; "London (Greater London)" → "London". */
export function cleanCity(city: string): string {
  return city.split(/[,(/]/)[0].trim().slice(0, 60);
}

/** WMO weather interpretation codes. */
export function describeCode(code: number): string {
  if (code === 0) return "Clear";
  if (code <= 2) return "Partly cloudy";
  if (code === 3) return "Overcast";
  if (code === 45 || code === 48) return "Fog";
  if (code >= 51 && code <= 57) return "Drizzle";
  if (code >= 61 && code <= 65) return code === 65 ? "Heavy rain" : "Rain";
  if (code === 66 || code === 67) return "Freezing rain";
  if (code >= 71 && code <= 77) return "Snow";
  if (code >= 80 && code <= 82) return code === 82 ? "Violent showers" : "Showers";
  if (code === 85 || code === 86) return "Snow showers";
  if (code >= 95) return "Thunderstorm";
  return "Unknown";
}

export function weatherFlags(w: Pick<KickoffWeather, "tempC" | "precipMm" | "windKmh" | "gustKmh" | "code">): string[] {
  const flags: string[] = [];
  const snow = (w.code >= 71 && w.code <= 77) || w.code === 85 || w.code === 86;
  if (snow) flags.push("Snow");
  else if (w.precipMm >= 2.5 || w.code === 65 || w.code === 82) flags.push("Heavy rain");
  if (w.code >= 95) flags.push("Thunderstorm");
  if (w.windKmh >= 40 || (w.gustKmh ?? 0) >= 65) flags.push("Strong wind");
  if (w.tempC <= 0) flags.push("Freezing");
  if (w.tempC >= 30) flags.push("Hot");
  return flags;
}

interface GeoResponse {
  results?: Array<{ name?: string; latitude?: number; longitude?: number; country_code?: string; population?: number; feature_code?: string }>;
}

/** Best match for a city: same country when known, then the largest population. */
export function pickPlace(raw: GeoResponse, cc: string | null): GeoPoint | null {
  const places = (raw.results ?? []).filter(
    (r) => typeof r.latitude === "number" && typeof r.longitude === "number" && (!cc || r.country_code === cc)
  );
  if (!places.length) return null;
  const best = places.reduce((a, b) => ((b.population ?? 0) > (a.population ?? 0) ? b : a));
  return { lat: best.latitude!, lon: best.longitude!, name: best.name ?? "" };
}

interface ForecastResponse {
  hourly?: {
    time?: string[];
    temperature_2m?: Array<number | null>;
    precipitation?: Array<number | null>;
    precipitation_probability?: Array<number | null>;
    wind_speed_10m?: Array<number | null>;
    wind_gusts_10m?: Array<number | null>;
    weather_code?: Array<number | null>;
  };
}

/** The hourly slot nearest kickoff (times are UTC, "YYYY-MM-DDTHH:MM"). */
export function pickHour(raw: ForecastResponse, kickoff: string): KickoffWeather | null {
  const h = raw.hourly;
  const times = h?.time ?? [];
  const k = Date.parse(kickoff);
  if (!times.length || !Number.isFinite(k)) return null;
  let best = -1;
  let gap = Infinity;
  times.forEach((t, i) => {
    const d = Math.abs(Date.parse(`${t}:00Z`) - k);
    if (d < gap) {
      gap = d;
      best = i;
    }
  });
  if (best < 0 || gap > 90 * 60_000) return null;
  const at = <T,>(arr: Array<T | null> | undefined) => arr?.[best] ?? null;
  const tempC = at(h?.temperature_2m);
  const windKmh = at(h?.wind_speed_10m);
  const code = at(h?.weather_code);
  if (tempC === null || windKmh === null || code === null) return null;
  const base = {
    time: new Date(Date.parse(`${times[best]}:00Z`)).toISOString(),
    tempC: Math.round(tempC),
    precipMm: Math.round((at(h?.precipitation) ?? 0) * 10) / 10,
    precipProbability: at(h?.precipitation_probability),
    windKmh: Math.round(windKmh),
    gustKmh: at(h?.wind_gusts_10m) === null ? null : Math.round(at(h?.wind_gusts_10m)!),
    code,
    summary: describeCode(code),
  };
  return { ...base, flags: weatherFlags(base) };
}

export interface WeatherDeps {
  cache: LayeredCache;
  fetchImpl?: typeof fetch;
  now?: () => number;
}

async function getJson<T>(url: string, fetchImpl: typeof fetch): Promise<T> {
  const res = await fetchImpl(url, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(5000) });
  if (!res.ok) throw new Error(`Open-Meteo HTTP ${res.status}`);
  return (await res.json()) as T;
}

/** Kickoff-hour forecast for a venue city. Never throws; null when unknown. */
export async function getKickoffWeather(
  venue: { city: string; country?: string | null },
  kickoff: string,
  deps: WeatherDeps
): Promise<KickoffWeather | null> {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const now = deps.now?.() ?? Date.now();
  const k = Date.parse(kickoff);
  const city = cleanCity(venue.city);
  if (!city || !Number.isFinite(k) || k - now > WEATHER_HORIZON_MS || now - k > 3 * 3600_000) return null;
  if (await deps.cache.get(FAIL_KEY)) return null;
  const cc = countryCode(venue.country);
  try {
    const geoKey = `wx:geo:v1:${cc ?? "any"}:${city.toLowerCase()}`;
    let point = (await deps.cache.get<GeoPoint | null>(geoKey))?.value;
    if (point === undefined) {
      const q = new URLSearchParams({ name: city, count: "10", language: "en", format: "json" });
      point = pickPlace(await getJson<GeoResponse>(`${GEOCODE_URL}?${q}`, fetchImpl), cc);
      await deps.cache.set(geoKey, point, point ? GEO_TTL : GEO_MISS_TTL, 0);
    }
    if (!point) return null;
    const day = new Date(k).toISOString().slice(0, 10);
    const lat = point.lat.toFixed(2);
    const lon = point.lon.toFixed(2);
    const { value } = await deps.cache.getOrLoad(`wx:fc:v1:${lat},${lon}:${day}`, { ttlSeconds: FORECAST_TTL, staleSeconds: FORECAST_STALE }, () => {
      const q = new URLSearchParams({
        latitude: lat,
        longitude: lon,
        hourly: "temperature_2m,precipitation,precipitation_probability,wind_speed_10m,wind_gusts_10m,weather_code",
        timezone: "UTC",
        start_date: day,
        end_date: day,
      });
      return getJson<ForecastResponse>(`${FORECAST_URL}?${q}`, fetchImpl);
    });
    return pickHour(value, kickoff);
  } catch (err) {
    console.error("[weather] lookup failed:", err);
    await deps.cache.set(FAIL_KEY, true, FAIL_TTL, 0);
    return null;
  }
}
