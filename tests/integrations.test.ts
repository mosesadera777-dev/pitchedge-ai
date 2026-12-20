import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@opennextjs/cloudflare", () => ({
  getCloudflareContext: () => {
    throw new Error("not on Cloudflare");
  },
}));

import { POST as clientError } from "@/app/api/client-error/route";
import { POST as analyze } from "@/app/api/jackpots/analyze/route";
import { POST as notifyRoute } from "@/app/api/notify/telegram/route";
import { GET as modelInputsRoute } from "@/app/api/model/inputs/route";
import { POST as modelReportRoute } from "@/app/api/model/report/route";
import { buildModelReport, isReportPayload } from "@/src/lib/model-report";
import { CLUBELO_FIXTURES_URL, findClubElo, getClubEloFixtures, parseClubEloFixtures } from "@/src/lib/clubelo";
import { buildCsp } from "@/src/lib/csp";
import { isSchemaMissingError } from "@/src/lib/db";
import { getDemoMatches } from "@/src/lib/demo-data";
import { createLayeredCache, memoryLayer } from "@/src/lib/edge-cache";
import { MAX_POSTS_PER_RUN, NotifyRunError, runTelegramNotifications } from "@/src/lib/notify-service";
import { resetRateLimits } from "@/src/lib/rate-limit";
import { buildEnvelope, parseDsn, resetSentryDedupe, scrub, sendToSentry } from "@/src/lib/sentry";
import type { Sql } from "@/src/lib/settlement-service";
import { metered } from "@/src/lib/subrequest-meter";
import { webAnalyticsToken } from "@/src/lib/site";
import { buildDailySlip, buildWeeklySlip } from "@/src/lib/slips";
import { parseDayFixtures } from "@/src/lib/team-news";
import { getTelegramConfig, telegramConfigProblems, sendTelegram, slipMessage, slipResultMessage, TelegramError } from "@/src/lib/telegram";
import { HUMAN_COOKIE, createHumanPass, verifyHumanPass } from "@/src/lib/turnstile";
import { cleanCity, countryCode, describeCode, getKickoffWeather, pickHour, pickPlace, weatherFlags } from "@/src/lib/weather";

const ORIGIN = "https://pitchedge.test";
const DSN = "https://abc123public@o4500000.ingest.sentry.io/4500001";
const TG_TOKEN = "123456789:AAH-testtoken_abcdefghijklmnopqrstuvwxy";

beforeEach(() => {
  resetRateLimits();
  resetSentryDedupe();
});

afterEach(() => {
  vi.unstubAllGlobals();
  for (const k of ["SENTRY_DSN", "TURNSTILE_SITE_KEY", "TURNSTILE_SECRET_KEY", "CF_WEB_ANALYTICS_TOKEN", "TELEGRAM_BOT_TOKEN", "TELEGRAM_CHAT_ID", "CRON_SECRET", "DATABASE_URL", "SITE_URL"]) {
    delete process.env[k];
  }
});

/* ---------------- Sentry ---------------- */

describe("Sentry reporting", () => {
  it("parses a DSN into the envelope endpoint and rejects junk", () => {
    expect(parseDsn(DSN)).toEqual({ envelopeUrl: "https://o4500000.ingest.sentry.io/api/4500001/envelope/", publicKey: "abc123public", dsn: DSN });
    expect(parseDsn("http://k@x.io/1")).toBeNull();
    expect(parseDsn("https://x.io/1")).toBeNull();
    expect(parseDsn("not a url")).toBeNull();
    expect(parseDsn(undefined)).toBeNull();
  });

  it("scrubs secrets and emails, and strips query strings from the route", () => {
    expect(scrub("failed for a.b@example.com with token=sk_live_123 at postgres://u:p@h/db")).toBe(
      "failed for [email] with token=[redacted] at postgres://[redacted]"
    );
    expect(scrub(`GET https://api.telegram.org/bot${TG_TOKEN}/sendMessage`)).not.toContain("AAH-testtoken");
    const env = buildEnvelope(new TypeError("boom key=abc"), { path: "/api/matches?id=1&key=x", method: "GET", source: "request" }, parseDsn(DSN)!);
    const [header, item, event] = env.split("\n").map((l) => JSON.parse(l));
    expect(header.dsn).toBe(DSN);
    expect(item.type).toBe("event");
    expect(event.transaction).toBe("/api/matches");
    expect(event.exception.values[0]).toMatchObject({ type: "TypeError", value: "boom key=[redacted]" });
    // No user, request (headers/cookies) or IP context is ever attached.
    expect(Object.keys(event).sort()).toEqual(["environment", "event_id", "exception", "level", "platform", "release", "tags", "timestamp", "transaction"]);
  });

  it("sends once per error per minute, and never without a DSN", async () => {
    const fetchImpl = vi.fn(async () => new Response(null, { status: 200 }));
    expect(await sendToSentry(new Error("x"), {}, fetchImpl)).toBe(false);
    process.env.SENTRY_DSN = DSN;
    expect(await sendToSentry(new Error("x"), {}, fetchImpl)).toBe(true);
    expect(await sendToSentry(new Error("x"), {}, fetchImpl)).toBe(false);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(parseDsn(DSN)!.envelopeUrl);
    expect(new Headers(init.headers).get("x-sentry-auth")).toContain("sentry_key=abc123public");
    // A failing Sentry never throws.
    expect(await sendToSentry(new Error("y"), {}, async () => Promise.reject(new Error("down")))).toBe(false);
  });

  it("relays browser errors same-origin only", async () => {
    const send = vi.fn(async () => new Response(null, { status: 200 }));
    vi.stubGlobal("fetch", send);
    const req = (body: unknown, origin = ORIGIN) =>
      new Request(`${ORIGIN}/api/client-error`, { method: "POST", headers: { origin, "content-type": "application/json" }, body: JSON.stringify(body) });
    expect((await clientError(req({ message: "x" }, "https://evil.example"))).status).toBe(403);
    expect((await clientError(req({ message: "x", extra: 1 }))).status).toBe(400);
    expect((await clientError(req({ message: "no dsn" }))).status).toBe(204);
    expect(send).not.toHaveBeenCalled();
    process.env.SENTRY_DSN = DSN;
    expect((await clientError(req({ name: "TypeError", message: "render failed", path: "/jackpots" }))).status).toBe(204);
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1));
  });
});

/* ---------------- Turnstile ---------------- */

describe("Turnstile on the jackpot analyzer", () => {
  const post = (body: unknown, cookie?: string) =>
    new Request(`${ORIGIN}/api/jackpots/analyze`, {
      method: "POST",
      headers: { origin: ORIGIN, "content-type": "application/json", "cf-connecting-ip": "198.51.100.7", ...(cookie ? { cookie } : {}) },
      body: JSON.stringify(body),
    });
  const fixtures = [{ home: "Man City", away: "Brentford" }];

  beforeEach(() => {
    process.env.TURNSTILE_SITE_KEY = "1x00000000000000000000AA";
    process.env.TURNSTILE_SECRET_KEY = "1x0000000000000000000000000000000AA";
  });

  it("asks for the check, verifies a token once, then trusts the signed pass cookie", async () => {
    const verify = vi.fn(async (_url: string, init: RequestInit) => {
      const form = new URLSearchParams(String(init.body));
      return Response.json({ success: form.get("response") === "good-token" });
    });
    vi.stubGlobal("fetch", verify);

    const none = await analyze(post({ fixtures }));
    expect(none.status).toBe(403);
    expect(await none.json()).toMatchObject({ challenge: true });

    expect((await analyze(post({ fixtures, turnstileToken: "bad-token" }))).status).toBe(403);

    const ok = await analyze(post({ fixtures, turnstileToken: "good-token" }));
    expect(ok.status).toBe(200);
    const setCookie = ok.headers.get("set-cookie")!;
    expect(setCookie).toMatch(new RegExp(`^${HUMAN_COOKIE}=`));
    expect(setCookie).toMatch(/HttpOnly/);
    expect(setCookie).toMatch(/Secure/);
    const form = new URLSearchParams(String(verify.mock.calls.at(-1)![1].body));
    expect(form.get("remoteip")).toBe("198.51.100.7");

    verify.mockClear();
    const again = await analyze(post({ fixtures }, setCookie.split(";")[0]));
    expect(again.status).toBe(200);
    expect(verify).not.toHaveBeenCalled();
  });

  it("rejects forged passes and skips the check for demo analyses", async () => {
    vi.stubGlobal("fetch", async () => Response.json({ success: false }));
    const forged = await createHumanPass("some-other-secret");
    expect(await verifyHumanPass(forged, process.env.TURNSTILE_SECRET_KEY!)).toBe(false);
    expect((await analyze(post({ fixtures }, `${HUMAN_COOKIE}=${forged}`))).status).toBe(403);
    expect((await analyze(post({ fixtures, demo: true }))).status).toBe(200);
  });

  it("is off unless both keys are set", async () => {
    delete process.env.TURNSTILE_SECRET_KEY;
    expect((await analyze(post({ fixtures }))).status).toBe(200);
  });

  it("validates the token field", async () => {
    expect((await analyze(post({ fixtures, turnstileToken: 5 }))).status).toBe(400);
  });
});

describe("CSP for the optional Cloudflare scripts", () => {
  it("adds hosts only when enabled", () => {
    const base = buildCsp("n");
    expect(base).not.toMatch(/challenges\.cloudflare\.com|cloudflareinsights/);
    expect(base).not.toMatch(/frame-src/);
    const on = buildCsp("n", { turnstile: true, webAnalytics: true });
    expect(on).toMatch(/frame-src https:\/\/challenges\.cloudflare\.com/);
    expect(on).toMatch(/connect-src 'self' https:\/\/cloudflareinsights\.com/);
    expect(on).toMatch(/script-src [^;]*'strict-dynamic' https:\/\/challenges\.cloudflare\.com https:\/\/static\.cloudflareinsights\.com/);
  });

  it("only embeds a well-formed analytics token", () => {
    process.env.CF_WEB_ANALYTICS_TOKEN = '"><script>';
    expect(webAnalyticsToken()).toBeNull();
    process.env.CF_WEB_ANALYTICS_TOKEN = "0123456789abcdef0123456789abcdef";
    expect(webAnalyticsToken()).toBe("0123456789abcdef0123456789abcdef");
  });
});

/* ---------------- Weather ---------------- */

const GEO = {
  results: [
    { name: "London", latitude: 42.98, longitude: -81.23, country_code: "CA", population: 400000 },
    { name: "London", latitude: 51.5085, longitude: -0.1257, country_code: "GB", population: 8961989 },
    { name: "London", latitude: 37.13, longitude: -84.08, country_code: "US", population: 8000 },
  ],
};
const hourly = (day: string) => ({
  hourly: {
    time: [`${day}T14:00`, `${day}T15:00`, `${day}T16:00`],
    temperature_2m: [8.4, 7.6, 7.1],
    precipitation: [0.2, 3.1, 1.2],
    precipitation_probability: [40, 85, 70],
    wind_speed_10m: [22, 44.6, 30],
    wind_gusts_10m: [40, 71, 50],
    weather_code: [61, 65, 63],
  },
});

describe("kickoff weather", () => {
  it("picks the venue's country and the kickoff hour", () => {
    expect(pickPlace(GEO, "GB")).toMatchObject({ lat: 51.5085, lon: -0.1257 });
    expect(pickPlace(GEO, null)?.lat).toBe(51.5085); // largest
    expect(pickPlace(GEO, "FR")).toBeNull();
    const w = pickHour(hourly("2026-12-26"), "2026-12-26T15:00:00Z")!;
    expect(w).toMatchObject({ tempC: 8, precipMm: 3.1, precipProbability: 85, windKmh: 45, gustKmh: 71, summary: "Heavy rain" });
    expect(w.flags).toEqual(["Heavy rain", "Strong wind"]);
    expect(pickHour(hourly("2026-12-26"), "2026-12-26T20:00:00Z")).toBeNull(); // no slot within 90 min
  });

  it("labels conditions", () => {
    expect(describeCode(0)).toBe("Clear");
    expect(describeCode(73)).toBe("Snow");
    expect(describeCode(95)).toBe("Thunderstorm");
    expect(weatherFlags({ tempC: -2, precipMm: 0, windKmh: 5, gustKmh: null, code: 71 })).toEqual(["Snow", "Freezing"]);
    expect(cleanCity("Saint-Denis, Seine-Saint-Denis")).toBe("Saint-Denis");
    expect(countryCode("England")).toBe("GB");
    expect(countryCode("Atlantis")).toBeNull();
  });

  it("geocodes once, caches the forecast and backs off after a failure", async () => {
    const cache = createLayeredCache([memoryLayer()]);
    const now = Date.parse("2026-12-24T12:00:00Z");
    const calls: string[] = [];
    const fetchImpl = vi.fn(async (url: string) => {
      calls.push(new URL(url).host);
      return Response.json(url.includes("geocoding") ? GEO : hourly("2026-12-26"));
    }) as unknown as typeof fetch;
    const venue = { city: "London", country: "England" };
    const w = await getKickoffWeather(venue, "2026-12-26T15:00:00Z", { cache, fetchImpl, now: () => now });
    expect(w?.summary).toBe("Heavy rain");
    await getKickoffWeather(venue, "2026-12-26T15:00:00Z", { cache, fetchImpl, now: () => now });
    expect(calls).toEqual(["geocoding-api.open-meteo.com", "api.open-meteo.com"]);
    // Too far ahead: no call at all.
    expect(await getKickoffWeather(venue, "2027-01-10T15:00:00Z", { cache, fetchImpl, now: () => now })).toBeNull();
    expect(calls).toHaveLength(2);

    const cache2 = createLayeredCache([memoryLayer()]);
    const failing = vi.fn(async () => new Response("no", { status: 503 })) as unknown as typeof fetch;
    expect(await getKickoffWeather(venue, "2026-12-26T15:00:00Z", { cache: cache2, fetchImpl: failing, now: () => now })).toBeNull();
    expect(await getKickoffWeather(venue, "2026-12-26T15:00:00Z", { cache: cache2, fetchImpl: failing, now: () => now })).toBeNull();
    expect(failing).toHaveBeenCalledTimes(1);
  });

  it("reads the venue from API-Football day fixtures", () => {
    const [f] = parseDayFixtures([
      {
        fixture: { id: 1, date: "2026-12-26T15:00:00+00:00", venue: { name: "Emirates Stadium", city: "London" } },
        league: { id: 39, name: "Premier League", country: "England" },
        teams: { home: { id: 42, name: "Arsenal" }, away: { id: 49, name: "Chelsea" } },
      },
    ]);
    expect(f.venue).toEqual({ name: "Emirates Stadium", city: "London" });
  });
});

/* ---------------- ClubElo ---------------- */

const gdCols = ["GD<-5", ...[-5, -4, -3, -2, -1, 0, 1, 2, 3, 4, 5].map((v) => `GD=${v}`), "GD>5"];
const row = (date: string, country: string, home: string, away: string, away_: number, draw: number, home_: number) => {
  // spread the away mass over -1, draw on 0, home mass over +1/+2
  const vals = gdCols.map((c) => (c === "GD=-1" ? away_ : c === "GD=0" ? draw : c === "GD=1" ? home_ * 0.6 : c === "GD=2" ? home_ * 0.4 : 0));
  return [date, country, home, away, ...vals, "0.1", "0.05"].join(",");
};
const CLUBELO_CSV = [
  ["Date", "Country", "Home", "Away", ...gdCols, "R:0-0", "R:1-0"].join(","),
  row("2026-12-26", "ENG", "Arsenal", "Chelsea", 0.25, 0.27, 0.48),
  row("2026-12-26", "ENG", "Man City", "Forest", 0.1, 0.18, 0.72),
  row("2026-12-26", "GER", "Bayern", "Dortmund", 0.2, 0.2, 0.6),
  "2026-12-26,ESP,Broken,Row,x,y",
].join("\n");

describe("ClubElo second opinion", () => {
  it("turns goal-difference probabilities into 1X2", () => {
    const rows = parseClubEloFixtures(CLUBELO_CSV);
    expect(rows).toHaveLength(3);
    expect(rows[0]).toMatchObject({ date: "2026-12-26", country: "ENG", home: "Arsenal", away: "Chelsea" });
    expect(rows[0].probs.home).toBeCloseTo(0.48, 6);
    expect(rows[0].probs.draw).toBeCloseTo(0.27, 6);
    expect(rows[0].probs.away).toBeCloseTo(0.25, 6);
    expect(parseClubEloFixtures("Date,Country,Home,Away\n2026-12-26,ENG,A,B")).toEqual([]);
  });

  it("matches by league country, date and names", () => {
    const rows = parseClubEloFixtures(CLUBELO_CSV);
    const m = (leagueCode: string, home: string, away: string, kickoff = "2026-12-26T20:00:00Z") =>
      findClubElo(rows, { leagueCode, kickoff, home: [home], away: [away] });
    expect(m("PL", "Arsenal FC", "Chelsea FC")?.home).toBeCloseTo(0.48, 6);
    expect(m("PL", "Manchester City FC", "Nottingham Forest FC")?.home).toBeCloseTo(0.72, 6);
    expect(m("BL1", "FC Bayern München", "Borussia Dortmund")?.home).toBeCloseTo(0.6, 6);
    expect(m("PL", "Arsenal FC", "Chelsea FC", "2026-12-29T20:00:00Z")).toBeNull();
    expect(m("SA", "Arsenal FC", "Chelsea FC")).toBeNull(); // wrong country
    expect(m("CL", "Arsenal FC", "Chelsea FC")).toBeNull(); // not a domestic league
  });

  it("caches the CSV over plain HTTP and backs off when ClubElo is down", async () => {
    const cache = createLayeredCache([memoryLayer()]);
    const ok = vi.fn(async () => new Response(CLUBELO_CSV)) as unknown as typeof fetch;
    expect(await getClubEloFixtures({ cache, fetchImpl: ok })).toHaveLength(3);
    expect(await getClubEloFixtures({ cache, fetchImpl: ok })).toHaveLength(3);
    expect(ok).toHaveBeenCalledTimes(1);
    expect((ok as unknown as ReturnType<typeof vi.fn>).mock.calls[0][0]).toBe(CLUBELO_FIXTURES_URL);

    const cache2 = createLayeredCache([memoryLayer()]);
    const down = vi.fn(async () => new Response("", { status: 500 })) as unknown as typeof fetch;
    expect(await getClubEloFixtures({ cache: cache2, fetchImpl: down })).toEqual([]);
    expect(await getClubEloFixtures({ cache: cache2, fetchImpl: down })).toEqual([]);
    expect(down).toHaveBeenCalledTimes(1);
  });

  it("treats an unreachable ClubElo as an outage: a warning, not an error", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const timeout = vi.fn(async () => {
      throw new DOMException("The operation was aborted due to timeout", "TimeoutError");
    }) as unknown as typeof fetch;
    const cache = createLayeredCache([memoryLayer()]);
    expect(await getClubEloFixtures({ cache, fetchImpl: timeout })).toEqual([]);
    expect(await getClubEloFixtures({ cache, fetchImpl: timeout })).toEqual([]);
    expect(timeout).toHaveBeenCalledTimes(1);
    expect(error).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith("[clubelo] unreachable, retrying in 6 h:", "TimeoutError");
    error.mockRestore();
    warn.mockRestore();
  });
});

/* ---------------- Telegram ---------------- */

const NOW = new Date("2026-12-20T07:30:00Z");
const daily = { ...buildDailySlip(getDemoMatches(NOW), NOW), generatedAt: NOW.toISOString() };
const weekly = { ...buildWeeklySlip(getDemoMatches(NOW), NOW), generatedAt: NOW.toISOString() };

function fakeSql(graded: Record<string, unknown>[] = [], week: { forecasts?: Record<string, unknown>[]; slips?: Record<string, unknown>[] } = {}) {
  const sent = new Set<string>();
  const log: string[] = [];
  const sql = (async (strings: TemplateStringsArray, ...values: unknown[]) => {
    const q = strings.join("?");
    log.push(q.replace(/\s+/g, " ").trim().slice(0, 40));
    if (q.includes("INSERT INTO notifications")) {
      const key = String(values[0]);
      if (sent.has(key)) return [];
      sent.add(key);
      return [{ key }];
    }
    if (q.includes("SELECT key FROM notifications")) {
      return (values[0] as string[]).filter((k) => sent.has(k)).map((key) => ({ key }));
    }
    if (q.includes("DELETE FROM notifications")) {
      sent.delete(String(values[0]));
      return [];
    }
    if (q.includes("FROM forecast_log")) return week.forecasts ?? [];
    if (q.includes("SELECT kind, status, legs_won")) return week.slips ?? [];
    if (q.includes("FROM slip_snapshots")) return graded;
    return [];
  }) as unknown as Sql;
  return { sql, sent, log };
}

const gradedRow = {
  id: 7,
  kind: "daily",
  period_key: "2026-12-19",
  slip: { ...daily, key: "2026-12-19", title: "Daily Top-5 <Slip>" },
  leg_results: daily.legs.map((_, i) => ({ result: i === 0 ? "LOST" : "WON", finalScore: { home: 2, away: i } })),
  generated_at: "2026-12-19T06:00:00Z",
  graded_at: "2026-12-19T23:00:00Z",
  status: "LOST",
};
const currentRow = (slip: typeof daily, id: number) => ({
  id,
  kind: slip.kind,
  period_key: slip.key,
  slip,
  leg_results: [],
  generated_at: slip.generatedAt,
  graded_at: null,
  status: "PENDING",
});

describe("Telegram posts", () => {
  it("only accepts well-formed bot tokens and chat ids", () => {
    process.env.TELEGRAM_BOT_TOKEN = TG_TOKEN;
    process.env.TELEGRAM_CHAT_ID = "@pitchedge_tips";
    expect(getTelegramConfig()).toEqual({ token: TG_TOKEN, chatId: "@pitchedge_tips" });
    process.env.TELEGRAM_CHAT_ID = "-1001234567890";
    expect(getTelegramConfig()?.chatId).toBe("-1001234567890");
    process.env.TELEGRAM_CHAT_ID = "pitchedge; drop";
    expect(getTelegramConfig()).toBeNull();
    process.env.TELEGRAM_CHAT_ID = "@pitchedge_tips";
    process.env.TELEGRAM_BOT_TOKEN = "nope";
    expect(getTelegramConfig()).toBeNull();
  });

  it("accepts common ways of pasting the token and chat id, and names what is wrong", () => {
    process.env.TELEGRAM_BOT_TOKEN = ` "bot${TG_TOKEN}" `;
    process.env.TELEGRAM_CHAT_ID = "https://t.me/pitchedge_tips/";
    expect(getTelegramConfig()).toEqual({ token: TG_TOKEN, chatId: "@pitchedge_tips" });
    process.env.TELEGRAM_BOT_TOKEN = `https://api.telegram.org/bot${TG_TOKEN}/getMe`;
    process.env.TELEGRAM_CHAT_ID = "pitchedge_tips";
    expect(getTelegramConfig()).toEqual({ token: TG_TOKEN, chatId: "@pitchedge_tips" });
    expect(telegramConfigProblems()).toEqual([]);
    process.env.TELEGRAM_CHAT_ID = "my channel!";
    process.env.TELEGRAM_BOT_TOKEN = "12345";
    const problems = telegramConfigProblems();
    expect(problems.join(" ")).toMatch(/TELEGRAM_BOT_TOKEN is not a bot token/);
    expect(problems.join(" ")).toMatch(/TELEGRAM_CHAT_ID is not a channel/);
    expect(problems.join(" ")).not.toContain("my channel");
  });

  it("formats slips and results as escaped HTML with the disclaimer", () => {
    const msg = slipMessage(daily, "https://pitchedge.test");
    expect(msg).toContain(`<b>${daily.title}</b>`);
    expect(msg).toContain("https://pitchedge.test/betslips");
    expect(msg).toMatch(/not betting advice/);
    const res = slipResultMessage({ ...gradedRowArchived(), title: "A <b> & C" }, "https://pitchedge.test");
    expect(res).toContain("A &lt;b&gt; &amp; C");
    expect(res).toMatch(/❌ Slip lost/);
    expect(res).toMatch(new RegExp(`${daily.legs.length - 1}/${daily.legs.length} legs hit`));
    expect(res).toContain(" 2-0 ");
  });

  it("never puts the bot token in an error", async () => {
    const err = await sendTelegram({ token: TG_TOKEN, chatId: "@x_chan1" }, "hi", async () => Response.json({ description: "Bad Request: chat not found" }, { status: 400 })).catch((e) => e);
    expect(err).toBeInstanceOf(TelegramError);
    expect(err.message).toBe("Telegram HTTP 400: Bad Request: chat not found");
    expect(err.message).not.toContain(TG_TOKEN);
  });

  it("posts each slip and result once, and retries a failed post next run", async () => {
    const { sql, sent, log } = fakeSql([gradedRow, currentRow(daily, 8), currentRow(weekly, 9)]);
    const posted: string[] = [];
    let fail = true;
    const fetchImpl = (async (_url: string, init: RequestInit) => {
      const text = JSON.parse(String(init.body)).text as string;
      if (fail && text.includes("Slip lost")) return Response.json({ description: "flood" }, { status: 429 });
      posted.push(text.split("\n")[0]);
      return Response.json({ ok: true });
    }) as unknown as typeof fetch;
    const deps = {
      sql,
      telegram: { token: TG_TOKEN, chatId: "@pitchedge_tips" },
      siteUrl: "https://pitchedge.test",
      now: NOW,
      fetchImpl,
    };
    const first = await runTelegramNotifications(deps);
    expect(first.failed).toEqual(["result:daily:2026-12-19"]);
    expect(first.posted).toEqual([`slip:daily:${daily.key}`, `slip:weekly:${weekly.key}`]);
    expect(sent.has("result:daily:2026-12-19")).toBe(false); // released for a retry
    expect(first.errors).toEqual(["Telegram HTTP 429: flood"]);
    expect(log.some((q) => q.startsWith("CREATE TABLE IF NOT EXISTS notif"))).toBe(true);

    fail = false;
    const second = await runTelegramNotifications(deps);
    expect(second.posted).toEqual(["result:daily:2026-12-19"]);
    const third = await runTelegramNotifications(deps);
    expect(third.posted).toEqual([]);
    expect(posted).toHaveLength(3);
    // Each run: one read of the archive; no grading or slip building.
    expect(log.filter((q) => q.startsWith("SELECT id, kind"))).toHaveLength(3); // 3 runs
    expect(log.some((q) => q.startsWith("UPDATE"))).toBe(false);
  });

  it("posts last week's review once, with forecasts and slips", async () => {
    const forecasts = [
      ...Array.from({ length: 6 }, () => ({ p_home: 0.6, p_draw: 0.25, p_away: 0.15, outcome: "home" })),
      ...Array.from({ length: 4 }, () => ({ p_home: 0.6, p_draw: 0.25, p_away: 0.15, outcome: "away" })),
    ];
    const slips = [
      { kind: "daily", status: "WON", legs_won: 5, legs_lost: 0 },
      { kind: "daily", status: "LOST", legs_won: 3, legs_lost: 2 },
      { kind: "daily", status: "PENDING", legs_won: 0, legs_lost: 0 },
      { kind: "weekly", status: "LOST", legs_won: 4, legs_lost: 1 },
    ];
    const { sql, sent } = fakeSql([], { forecasts, slips });
    const texts: string[] = [];
    const deps = {
      sql,
      telegram: { token: TG_TOKEN, chatId: "@pitchedge_tips" },
      siteUrl: "https://pitchedge.test",
      now: NOW, // Sunday 2026-12-20, so last week is W50 (7-13 Dec)
      fetchImpl: (async (_u: string, init: RequestInit) => {
        texts.push(JSON.parse(String(init.body)).text);
        return Response.json({ ok: true });
      }) as unknown as typeof fetch,
    };
    const first = await runTelegramNotifications(deps);
    expect(first.posted).toEqual(["summary:weekly:2026-W50"]);
    const msg = texts[0];
    expect(msg).toContain("<b>Week 50 review</b> (7 Dec to 13 Dec)");
    expect(msg).toContain("10 matches, favourite won 60%");
    expect(msg).toContain("Daily slips:</b> 1 of 2 won · legs 8/10 (80%)");
    expect(msg).toContain("Safe weekly slip:</b> lost (4/5 legs)");
    expect(msg).toContain("https://pitchedge.test/history");
    expect(sent.has("summary:weekly:2026-W50")).toBe(true);
    expect((await runTelegramNotifications(deps)).posted).toEqual([]);

    const empty = fakeSql();
    expect((await runTelegramNotifications({ ...deps, sql: empty.sql })).posted).toEqual([]); // nothing to report
  });

  it("caps posts per run and notes a slip that is not archived yet", async () => {
    const { sql } = fakeSql(Array.from({ length: 6 }, (_, i) => ({ ...gradedRow, id: i, period_key: `2026-12-1${i}` })));
    const summary = await runTelegramNotifications({
      sql,
      telegram: { token: TG_TOKEN, chatId: "@pitchedge_tips" },
      siteUrl: "https://pitchedge.test",
      now: NOW,
      fetchImpl: (async () => Response.json({ ok: true })) as unknown as typeof fetch,
    });
    expect(summary.posted).toHaveLength(MAX_POSTS_PER_RUN);
    expect(summary.skipped).toContain("daily slip (not archived yet)");
  });

  it("names the failing step and database code, never the message", async () => {
    const boom = Object.assign(new Error("relation \"secret_stuff\" does not exist"), { code: "42501" });
    const sql = (async (strings: TemplateStringsArray) => {
      if (strings.join("?").includes("FROM slip_snapshots")) throw boom;
      return [];
    }) as unknown as Sql;
    const err = await runTelegramNotifications({
      sql,
      telegram: { token: TG_TOKEN, chatId: "@pitchedge_tips" },
      siteUrl: "https://pitchedge.test",
      now: NOW,
    }).catch((e) => e);
    expect(err).toBeInstanceOf(NotifyRunError);
    expect(err.stage).toBe("reading archived slips");
    expect(err.subrequests).toBe("0 subrequests");
    expect(err.dbCode).toBe("42501");
    expect(err.message).not.toContain("secret_stuff");
    expect(new NotifyRunError("x", new Error('Server error (HTTP status 507): {"msg":"secret"}')).transport).toBe("HTTP 507");
    expect(new NotifyRunError("x", new Error("Error connecting to database: TypeError: fetch failed")).transport).toBe("connection failed");
    const dropped = Object.assign(new Error("Error connecting to database: x"), {
      sourceError: new TypeError("Network connection lost to ep-cool-1.eu-central-1.aws.neon.tech with password=hunter2 https://ep.neon.tech/sql"),
    });
    const t = new NotifyRunError("x", dropped).transport!;
    expect(t).toMatch(/^connection failed \(TypeError: Network connection lost to \[host\]/);
    expect(t).not.toMatch(/hunter2|neon\.tech|https/);
    expect(new NotifyRunError("x", new Error("syntax error at or near")).transport).toBeUndefined();
  });

  it("counts subrequests by category, without URLs", async () => {
    vi.stubGlobal("fetch", async () => new Response("ok"));
    const text = await metered(async (m) => {
      await fetch("https://ep-cool-1.eu-central-1.aws.neon.tech/sql", { method: "POST" });
      await fetch("https://ep-cool-1.eu-central-1.aws.neon.tech/sql", { method: "POST" });
      await fetch(`https://api.telegram.org/bot${TG_TOKEN}/sendMessage`);
      await fetch("https://example.org/x");
      return m.describe();
    });
    expect(text).toBe("4 subrequests: database 2, other 1, telegram 1");
    await fetch("https://example.org/outside"); // not inside a metered run: not counted
  });

  it("recognises a missing table with or without a Postgres code", () => {
    expect(isSchemaMissingError(Object.assign(new Error("x"), { code: "42P01" }))).toBe(true);
    expect(isSchemaMissingError(new Error('relation "notifications" does not exist'))).toBe(true);
    expect(isSchemaMissingError(Object.assign(new Error('relation "x" does not exist'), { code: "42501" }))).toBe(false);
    expect(isSchemaMissingError(new Error("timeout"))).toBe(false);
  });

  it("guards the cron endpoint with CRON_SECRET", async () => {
    const call = (auth?: string) =>
      notifyRoute(new Request(`${ORIGIN}/api/notify/telegram`, { method: "POST", headers: auth ? { authorization: auth } : {} }));
    expect((await call("Bearer x")).status).toBe(503); // not configured
    process.env.CRON_SECRET = "c".repeat(40);
    expect((await call()).status).toBe(401);
    expect((await call(`Bearer ${"d".repeat(40)}`)).status).toBe(401);
    const noTelegram = await call(`Bearer ${"c".repeat(40)}`);
    expect(noTelegram.status).toBe(503);
    expect((await noTelegram.json()).error).toMatch(/TELEGRAM_BOT_TOKEN is not set; TELEGRAM_CHAT_ID is not set/);
    process.env.TELEGRAM_BOT_TOKEN = TG_TOKEN;
    process.env.TELEGRAM_CHAT_ID = "@pitchedge_tips";
    const noDb = await call(`Bearer ${"c".repeat(40)}`);
    expect(noDb.status).toBe(503);
    expect((await noDb.json()).error).toMatch(/DATABASE_URL/);
  });
});

function gradedRowArchived() {
  return {
    id: 7,
    kind: "daily" as const,
    key: "2026-12-19",
    title: daily.title,
    windowLabel: daily.windowLabel,
    generatedAt: "2026-12-19T06:00:00Z",
    gradedAt: "2026-12-19T23:00:00Z",
    combinedProbability: daily.combinedProbability,
    combinedFairOdds: daily.combinedFairOdds,
    legs: daily.legs.map((l, i) => ({ ...l, result: (i === 0 ? "LOST" : "WON") as "LOST" | "WON", finalScore: { home: 2, away: i } })),
    tally: { total: daily.legs.length, won: daily.legs.length - 1, lost: 1, void: 0, pending: 0, status: "LOST" as const },
  };
}

/* ---------------- Scheduled backtest ---------------- */

describe("scheduled backtest endpoints", () => {
  const get = (q: string, auth?: string) =>
    modelInputsRoute(new Request(`${ORIGIN}/api/model/inputs${q}`, { headers: auth ? { authorization: auth } : {} }));
  const post = (body: string, auth?: string) =>
    modelReportRoute(new Request(`${ORIGIN}/api/model/report`, { method: "POST", body, headers: auth ? { authorization: auth } : {} }));
  const secret = "s".repeat(40);

  it("require CRON_SECRET", async () => {
    expect((await get("?league=PL", `Bearer ${secret}`)).status).toBe(503); // not configured
    process.env.CRON_SECRET = secret;
    expect((await get("?league=PL")).status).toBe(401);
    expect((await get("?league=PL", `Bearer ${"x".repeat(40)}`)).status).toBe(401);
    expect((await post("{}", `Bearer ${"x".repeat(40)}`)).status).toBe(401);
  });

  it("validate the league and the report", async () => {
    process.env.CRON_SECRET = secret;
    const auth = `Bearer ${secret}`;
    expect((await get("?league=XX", auth)).status).toBe(400);
    expect((await get("?league=PL", auth)).status).toBe(202); // no API key here: never loads
    expect((await post("{}", auth)).status).toBe(503); // no DATABASE_URL
    process.env.DATABASE_URL = "postgresql://u:p@db.invalid/x";
    expect((await post("not json", auth)).status).toBe(400);
    expect((await post(JSON.stringify({ report: { source: "live" }, decision: {} }), auth)).status).toBe(400);
    expect((await post("x".repeat(1_000_001), auth)).status).toBe(413);
  });

  it("recognises a real report payload", () => {
    const built = JSON.parse(JSON.stringify(buildModelReport([], ["La Liga"])));
    expect(isReportPayload(built)).toBe(true);
    expect(isReportPayload({ ...built, report: { ...built.report, source: "unavailable" } })).toBe(false);
    expect(isReportPayload(null)).toBe(false);
  });
});

