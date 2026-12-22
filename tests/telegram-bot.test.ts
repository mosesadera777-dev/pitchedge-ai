import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@opennextjs/cloudflare", () => ({
  getCloudflareContext: () => {
    throw new Error("not on Cloudflare");
  },
}));

import { POST as webhook } from "@/app/api/telegram/webhook/route";
import { POST as setup } from "@/app/api/telegram/setup/route";
import { getDemoMatches } from "@/src/lib/demo-data";
import { emptyLiveTrackRecord } from "@/src/lib/forecast-log";
import { resetRateLimits } from "@/src/lib/rate-limit";
import { buildDailySlip, buildWeeklySlip } from "@/src/lib/slips";
import { parseCommand, parseUpdate, replyFor, sendMessageBody, webhookSecret, type BotDeps } from "@/src/lib/telegram-bot";

const TG_TOKEN = "123456789:AAH-testtoken_abcdefghijklmnopqrstuvwxy";
const ORIGIN = "https://pitchedge.test";
const NOW = new Date("2026-12-19T08:00:00Z");

beforeEach(() => resetRateLimits());
afterEach(() => {
  vi.unstubAllGlobals();
  for (const k of ["TELEGRAM_BOT_TOKEN", "CRON_SECRET", "SITE_URL", "FOOTBALL_DATA_API_KEY"]) delete process.env[k];
});

const msg = (text: string | undefined, type = "private") => ({ message_id: 5, chat: { id: 42, type }, text });

function deps(over: Partial<BotDeps> = {}): BotDeps {
  const matches = getDemoMatches(NOW);
  return {
    siteUrl: ORIGIN,
    now: () => NOW,
    getSlips: async () => ({
      source: "live",
      generatedAt: NOW.toISOString(),
      daily: { ...buildDailySlip(matches, NOW), generatedAt: NOW.toISOString() },
      weekly: { ...buildWeeklySlip(matches, NOW), generatedAt: NOW.toISOString() },
    }),
    getMatches: async () => ({ source: "live", generatedAt: NOW.toISOString(), activeProviders: [], matches }),
    getTrackRecord: async () => emptyLiveTrackRecord(true),
    ...over,
  };
}

describe("Telegram bot commands", () => {
  it("parses commands, with or without the bot's @name", () => {
    expect(parseCommand("/today")).toBe("today");
    expect(parseCommand("  /Weekly please")).toBe("weekly");
    expect(parseCommand("/today@PitchEdgeBot", "pitchedgebot")).toBe("today");
    expect(parseCommand("/today@OtherBot", "PitchEdgeBot")).toBeNull();
    expect(parseCommand("/dance")).toBe("unknown");
    expect(parseCommand("hello")).toBeNull();
    expect(parseCommand(undefined)).toBeNull();
  });

  it("validates updates and ignores what it doesn't use", () => {
    expect(parseUpdate(null)).toBeNull();
    expect(parseUpdate({})).toBeNull();
    expect(parseUpdate({ update_id: 1, edited_message: {} })).toEqual({ update_id: 1 });
    const u = parseUpdate({ update_id: 2, message: { message_id: 3, chat: { id: -100, type: "group" }, text: "/help" } });
    expect(u?.message).toEqual({ message_id: 3, chat: { id: -100, type: "group" }, text: "/help" });
  });

  it("answers each command", async () => {
    expect(await replyFor(msg("/start"), deps())).toMatch(/\/today/);
    expect(await replyFor(msg("/today"), deps())).toMatch(/Top-5|Daily|fair/i);
    expect(await replyFor(msg("/weekly"), deps())).toMatch(/fair/);
    expect(await replyFor(msg("/next"), deps())).toMatch(/Strongest signals|No strong signals/);
    expect(await replyFor(msg("/record"), deps())).toMatch(/being logged/);
    expect(await replyFor(msg("/nope"), deps())).toMatch(/Unknown command/);
  });

  it("stays quiet on group chatter but nudges in private chats", async () => {
    expect(await replyFor(msg("nice game", "group"), deps())).toBeNull();
    expect(await replyFor(msg("hi"), deps())).toMatch(/\/help/);
  });

  it("says plainly when live data is unavailable", async () => {
    const demo = deps({
      getSlips: async () => ({ ...(await deps().getSlips()), source: "demo-fallback" }),
      getMatches: async () => ({ source: "demo-fallback", generatedAt: "", activeProviders: [], matches: [] }),
    });
    expect(await replyFor(msg("/today"), demo)).toMatch(/unavailable/);
    expect(await replyFor(msg("/next"), demo)).toMatch(/unavailable/);
  });

  it("builds a webhook reply body", () => {
    const body = sendMessageBody(42, "x".repeat(5000), 9);
    expect(body).toMatchObject({ method: "sendMessage", chat_id: 42, parse_mode: "HTML", reply_parameters: { message_id: 9 } });
    expect(body.text.length).toBe(4096);
  });

  it("derives a stable, Telegram-safe webhook secret", async () => {
    const a = await webhookSecret(TG_TOKEN);
    expect(a).toMatch(/^[A-Za-z0-9_-]{40,64}$/);
    expect(await webhookSecret(TG_TOKEN)).toBe(a);
    expect(await webhookSecret(TG_TOKEN.replace("AAH", "BBH"))).not.toBe(a);
  });
});

describe("Telegram webhook route", () => {
  const post = (body: unknown, secret?: string) =>
    webhook(
      new Request(`${ORIGIN}/api/telegram/webhook`, {
        method: "POST",
        headers: { "content-type": "application/json", ...(secret ? { "x-telegram-bot-api-secret-token": secret } : {}) },
        body: JSON.stringify(body),
      })
    );
  const update = (text: string) => ({ update_id: 1, message: { message_id: 7, chat: { id: 42, type: "private" }, text } });

  it("is off without a bot token and rejects a wrong secret", async () => {
    expect((await post(update("/help"), "x")).status).toBe(503);
    process.env.TELEGRAM_BOT_TOKEN = TG_TOKEN;
    expect((await post(update("/help"))).status).toBe(401);
    expect((await post(update("/help"), "wrong")).status).toBe(401);
  });

  it("replies in the response body", async () => {
    process.env.TELEGRAM_BOT_TOKEN = TG_TOKEN;
    process.env.SITE_URL = ORIGIN;
    const res = await post(update("/help"), await webhookSecret(TG_TOKEN));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({ method: "sendMessage", chat_id: 42, parse_mode: "HTML" });
    expect(body.text).toMatch(/\/record/);
  });

  it("acknowledges updates it ignores, so Telegram doesn't retry them", async () => {
    process.env.TELEGRAM_BOT_TOKEN = TG_TOKEN;
    const secret = await webhookSecret(TG_TOKEN);
    expect(await (await post({ update_id: 3 }, secret)).json()).toEqual({ ok: true });
    expect(await (await post({ junk: true }, secret)).json()).toEqual({ ok: true });
  });

  it("rate-limits per chat without an error status", async () => {
    process.env.TELEGRAM_BOT_TOKEN = TG_TOKEN;
    process.env.SITE_URL = ORIGIN;
    const secret = await webhookSecret(TG_TOKEN);
    let last: unknown = null;
    for (let i = 0; i < 21; i++) last = await (await post(update("/help"), secret)).json();
    expect(last).toEqual({ ok: true });
  });

  it("answers /today with demo data when no fixture key is set", async () => {
    process.env.TELEGRAM_BOT_TOKEN = TG_TOKEN;
    process.env.SITE_URL = ORIGIN;
    const body = await (await post(update("/today"), await webhookSecret(TG_TOKEN))).json();
    expect(body.method).toBe("sendMessage");
    expect(body.text).toMatch(/unavailable/);
  });
});

describe("Telegram setup route", () => {
  it("registers the webhook with the derived secret", async () => {
    process.env.CRON_SECRET = "c".repeat(40);
    process.env.TELEGRAM_BOT_TOKEN = TG_TOKEN;
    process.env.SITE_URL = ORIGIN;
    const calls: Array<{ method: string; body: Record<string, unknown> }> = [];
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      const method = url.split("/").pop()!;
      calls.push({ method, body: JSON.parse(String(init.body)) });
      const result = method === "getMe" ? { username: "PitchEdgeBot" } : method === "getWebhookInfo" ? { url: `${ORIGIN}/api/telegram/webhook`, pending_update_count: 0 } : true;
      return new Response(JSON.stringify({ ok: true, result }));
    });
    const res = await setup(new Request(`${ORIGIN}/api/telegram/setup`, { method: "POST", headers: { authorization: `Bearer ${"c".repeat(40)}` } }));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ bot: "@PitchEdgeBot", webhook: "set", commands: "set", pending: 0 });
    const hook = calls.find((c) => c.method === "setWebhook")!;
    expect(hook.body).toMatchObject({ url: `${ORIGIN}/api/telegram/webhook`, secret_token: await webhookSecret(TG_TOKEN), allowed_updates: ["message"] });
  });

  it("needs CRON_SECRET", async () => {
    process.env.CRON_SECRET = "c".repeat(40);
    const res = await setup(new Request(`${ORIGIN}/api/telegram/setup`, { method: "POST" }));
    expect(res.status).toBe(401);
  });
});
