import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// ---- Mocks ---------------------------------------------------------------

// Not running on Workers: rate limiting falls back to the in-memory limiter.
vi.mock("@opennextjs/cloudflare", () => ({
  getCloudflareContext: () => {
    throw new Error("not on Cloudflare");
  },
}));

// Fake Neon tagged-template client. `dbBehaviour` controls what queries return.
const dbBehaviour: { fail: Error | null; rows: Record<string, unknown>[] } = { fail: null, rows: [] };
const queries: string[] = [];
vi.mock("@/src/lib/db", () => ({
  isDatabaseConfigured: () => Boolean(process.env.DATABASE_URL),
  isSchemaMissingError: () => false,
  getDb: () => async (strings: TemplateStringsArray) => {
    queries.push(strings.join("?"));
    if (dbBehaviour.fail) throw dbBehaviour.fail;
    return dbBehaviour.rows;
  },
}));

import { SignJWT } from "jose";
import { POST as login } from "@/app/api/auth/login/route";
import { POST as logout } from "@/app/api/auth/logout/route";
import { GET as session } from "@/app/api/auth/session/route";
import { DELETE as del, GET as listHistory, PATCH as patch, POST as save } from "@/app/api/history/route";
import { createSessionToken, timingSafeEqual } from "@/src/lib/auth";
import { buildCsp } from "@/src/lib/csp";
import { resetRateLimits } from "@/src/lib/rate-limit";

// ---- Helpers -------------------------------------------------------------

const ORIGIN = "https://pitchedge.test";
const PASSWORD = "correct horse battery staple";
const SECRET = "test-secret-that-is-definitely-longer-than-32-chars";

function req(
  path: string,
  init: { method?: string; body?: unknown; rawBody?: string; cookie?: string; origin?: string | null; contentType?: string; ip?: string } = {}
) {
  const headers = new Headers();
  if (init.origin !== null) headers.set("origin", init.origin ?? ORIGIN);
  if (init.cookie) headers.set("cookie", init.cookie);
  headers.set("cf-connecting-ip", init.ip ?? "203.0.113.7");
  let body: string | undefined;
  if (init.rawBody !== undefined || init.body !== undefined) {
    body = init.rawBody ?? JSON.stringify(init.body);
    headers.set("content-type", init.contentType ?? "application/json");
  }
  return new Request(`${ORIGIN}${path}`, { method: init.method ?? "GET", headers, body });
}

async function signIn(): Promise<string> {
  const res = await login(req("/api/auth/login", { method: "POST", body: { password: PASSWORD } }));
  expect(res.status).toBe(200);
  const setCookie = res.headers.get("set-cookie") ?? "";
  return setCookie.split(";")[0]; // "pe_session=<jwt>"
}

const validPick = {
  match_id: "fd-123",
  match_label: "Arsenal vs Chelsea",
  league: "Premier League",
  tier: "Lean",
  ai_assessment: "Arsenal win or draw",
  odds: 1.35,
  stake_units: 1,
  confidence: 70,
  kickoff: "2026-12-20T15:00:00Z",
};

const savedRow = {
  id: 1, match_id: "fd-123", match_label: "Arsenal vs Chelsea", league: "Premier League", tier: "Lean",
  ai_assessment: "Arsenal win or draw", odds: "1.35", stake_units: 1, confidence: 70, result: "PENDING",
  net_units: "0", kickoff: null, created_at: "2026-12-17T00:00:00Z",
};

beforeEach(() => {
  process.env.ADMIN_PASSWORD = PASSWORD;
  process.env.JWT_SECRET = SECRET;
  process.env.DATABASE_URL = "postgres://fake";
  dbBehaviour.fail = null;
  dbBehaviour.rows = [savedRow];
  queries.length = 0;
  resetRateLimits();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => vi.restoreAllMocks());

// ---- Tests ---------------------------------------------------------------

describe("unauthorized access", () => {
  it("rejects every write without a session with 401 and never touches the DB", async () => {
    const responses = await Promise.all([
      save(req("/api/history", { method: "POST", body: validPick })),
      patch(req("/api/history", { method: "PATCH", body: { id: 1, result: "WON" } })),
      del(req("/api/history?id=1", { method: "DELETE" })),
    ]);
    for (const r of responses) {
      expect(r.status).toBe(401);
      expect(await r.json()).toEqual({ error: "Sign in required." });
    }
    expect(queries).toHaveLength(0);
  });

  it("rejects forged, tampered and expired tokens", async () => {
    const forged = await new SignJWT({ role: "admin" })
      .setProtectedHeader({ alg: "HS256" })
      .setIssuer("pitchedge-ai")
      .setAudience("pitchedge-admin")
      .setExpirationTime("1h")
      .sign(new TextEncoder().encode("some-other-secret-of-at-least-32-characters"));
    const expired = await new SignJWT({ role: "admin" })
      .setProtectedHeader({ alg: "HS256" })
      .setIssuer("pitchedge-ai")
      .setAudience("pitchedge-admin")
      .setIssuedAt(Math.floor(Date.now() / 1000) - 7200)
      .setExpirationTime(Math.floor(Date.now() / 1000) - 3600)
      .sign(new TextEncoder().encode(SECRET));
    const valid = await createSessionToken(new TextEncoder().encode(SECRET));
    const tampered = valid.slice(0, -2) + (valid.endsWith("AA") ? "BB" : "AA");

    for (const token of [forged, expired, tampered, "not-a-jwt"]) {
      const res = await save(req("/api/history", { method: "POST", body: validPick, cookie: `pe_session=${token}` }));
      expect(res.status).toBe(401);
    }
  });

  it("keeps read-only endpoints public", async () => {
    const res = await listHistory();
    expect(res.status).toBe(200);
    const s = await session(req("/api/auth/session"));
    expect(await s.json()).toEqual({ authenticated: false, authConfigured: true });
  });

  it("fails closed when auth secrets are missing or weak", async () => {
    process.env.JWT_SECRET = "too-short";
    const write = await save(req("/api/history", { method: "POST", body: validPick }));
    expect(write.status).toBe(503);
    const signin = await login(req("/api/auth/login", { method: "POST", body: { password: PASSWORD } }));
    expect(signin.status).toBe(503);
  });
});

describe("login / logout", () => {
  it("rejects a wrong password with 401 and sets no cookie", async () => {
    const res = await login(req("/api/auth/login", { method: "POST", body: { password: "nope" } }));
    expect(res.status).toBe(401);
    expect(res.headers.get("set-cookie")).toBeNull();
  });

  it("issues an HttpOnly, Secure, SameSite=Lax session cookie on valid login", async () => {
    const res = await login(req("/api/auth/login", { method: "POST", body: { password: PASSWORD } }));
    expect(res.status).toBe(200);
    const cookie = res.headers.get("set-cookie") ?? "";
    expect(cookie).toMatch(/^pe_session=ey/);
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/Secure/i);
    expect(cookie).toMatch(/SameSite=lax/i);
    expect(cookie).toMatch(/Path=\//);
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it("authenticates the session and allows writes, then logout clears the cookie", async () => {
    const cookie = await signIn();
    const s = await session(req("/api/auth/session", { cookie }));
    expect((await s.json()).authenticated).toBe(true);

    const created = await save(req("/api/history", { method: "POST", body: validPick, cookie }));
    expect(created.status).toBe(201);

    const out = await logout(req("/api/auth/logout", { method: "POST" }));
    expect(out.status).toBe(200);
    const cleared = out.headers.get("set-cookie") ?? "";
    expect(cleared).toMatch(/^pe_session=;/);
    expect(cleared).toMatch(/Max-Age=0/i);
  });

  it("rate-limits repeated login attempts with 429 and Retry-After", async () => {
    const attempt = () => login(req("/api/auth/login", { method: "POST", body: { password: "guess" }, ip: "198.51.100.9" }));
    for (let i = 0; i < 5; i++) expect((await attempt()).status).toBe(401);
    const blocked = await attempt();
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get("retry-after"))).toBeGreaterThan(0);
    // A different client is unaffected.
    const other = await login(req("/api/auth/login", { method: "POST", body: { password: PASSWORD }, ip: "198.51.100.10" }));
    expect(other.status).toBe(200);
  });

  it("validates the login body strictly", async () => {
    const cases = [
      req("/api/auth/login", { method: "POST", body: { password: PASSWORD, admin: true } }),
      req("/api/auth/login", { method: "POST", body: { password: 123 } }),
      req("/api/auth/login", { method: "POST", body: { password: "x".repeat(300) } }),
    ];
    for (const r of cases) expect((await login(r)).status).toBe(400);
  });
});

describe("CSRF origin checks", () => {
  it("rejects cross-origin and origin-less writes even with a valid session", async () => {
    const cookie = await signIn();
    const cross = await save(req("/api/history", { method: "POST", body: validPick, cookie, origin: "https://evil.example" }));
    expect(cross.status).toBe(403);
    const none = await save(req("/api/history", { method: "POST", body: validPick, cookie, origin: null }));
    expect(none.status).toBe(403);
    const loginCross = await login(req("/api/auth/login", { method: "POST", body: { password: PASSWORD }, origin: "https://evil.example" }));
    expect(loginCross.status).toBe(403);
    expect(queries).toHaveLength(0);
  });
});

describe("input validation", () => {
  let cookie: string;
  beforeEach(async () => {
    cookie = await signIn();
  });

  it("rejects invalid, unknown-key and wrongly typed prediction bodies with 400", async () => {
    const bodies = [
      { ...validPick, match_label: "" },
      { ...validPick, odds: "1.35" },
      { ...validPick, confidence: 500 },
      { ...validPick, kickoff: "not a date" },
      { ...validPick, is_admin: true },
      [validPick],
    ];
    for (const body of bodies) {
      const res = await save(req("/api/history", { method: "POST", body, cookie }));
      expect(res.status).toBe(400);
    }
    expect(queries).toHaveLength(0);
  });

  it("enforces content type, JSON syntax and payload size", async () => {
    const wrongType = await save(req("/api/history", { method: "POST", rawBody: "a=b", contentType: "text/plain", cookie }));
    expect(wrongType.status).toBe(415);
    const malformed = await save(req("/api/history", { method: "POST", rawBody: "{oops", cookie }));
    expect(malformed.status).toBe(400);
    const huge = await save(req("/api/history", { method: "POST", body: { ...validPick, match_label: "x".repeat(10_000) }, cookie }));
    expect(huge.status).toBe(413);
  });

  it("validates PATCH and DELETE strictly", async () => {
    const badPatches = [{ id: 1, result: "MAYBE" }, { id: "1", result: "WON" }, { id: -4, result: "WON" }, { id: 1, result: "WON", net_units: 99 }];
    for (const body of badPatches) {
      expect((await patch(req("/api/history", { method: "PATCH", body, cookie }))).status).toBe(400);
    }
    for (const q of ["id=abc", "id=0", "id=1;DROP TABLE predictions", "id=99999999999", "id=1&x=2"]) {
      expect((await del(req(`/api/history?${q}`, { method: "DELETE", cookie }))).status).toBe(400);
    }
    const ok = await patch(req("/api/history", { method: "PATCH", body: { id: 1, result: "WON" }, cookie }));
    expect(ok.status).toBe(200);
  });

  it("never leaks database errors to the client", async () => {
    dbBehaviour.fail = new Error('relation "predictions" syntax error at or near "SELECT" — postgres://user:pw@host');
    const res = await save(req("/api/history", { method: "POST", body: validPick, cookie }));
    expect(res.status).toBe(500);
    const text = await res.text();
    expect(text).toBe(JSON.stringify({ error: "Failed to save prediction." }));
    expect(text).not.toMatch(/relation|postgres|SELECT|stack/i);
  });
});

describe("crypto + headers helpers", () => {
  it("compares secrets correctly", async () => {
    expect(await timingSafeEqual("abc", "abc")).toBe(true);
    expect(await timingSafeEqual("abc", "abd")).toBe(false);
    expect(await timingSafeEqual("abc", "abcd")).toBe(false);
  });

  it("builds a strict, nonce-based CSP", () => {
    const csp = buildCsp("NONCE123");
    expect(csp).toContain("script-src 'self' 'nonce-NONCE123' 'strict-dynamic'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).not.toContain("unsafe-eval");
    expect(buildCsp("n", { dev: true })).toContain("'unsafe-eval'");
  });
});
