import "server-only";
import { SignJWT, jwtVerify } from "jose";
import { readCookie } from "./auth";

/**
 * Cloudflare Turnstile bot check for the public jackpot analyzer (the one public endpoint
 * that spends API-Football / The Odds API quota per request). Optional: active only when
 * both TURNSTILE_SITE_KEY and TURNSTILE_SECRET_KEY are set.
 *
 * A visitor solves it once; the server then sets a signed, HttpOnly "human pass" cookie
 * valid for {@link HUMAN_PASS_SECONDS}, so later analyses don't need a fresh token.
 */

export const SITEVERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
export const HUMAN_COOKIE = "pe_human";
export const HUMAN_PASS_SECONDS = 2 * 3600;
const AUDIENCE = "pitchedge:human";
const SITE_KEY_RE = /^[0-9A-Za-z_-]{10,100}$/;

export interface TurnstileConfig {
  siteKey: string;
  secret: string;
}

export function getTurnstileConfig(): TurnstileConfig | null {
  const siteKey = process.env.TURNSTILE_SITE_KEY?.trim();
  const secret = process.env.TURNSTILE_SECRET_KEY?.trim();
  if (!siteKey || !secret || !SITE_KEY_RE.test(siteKey)) return null;
  return { siteKey, secret };
}

/** Site key for the browser widget (public by design), or null when Turnstile is off. */
export const turnstileSiteKey = (): string | null => getTurnstileConfig()?.siteKey ?? null;

const keyOf = (secret: string) => new TextEncoder().encode(`human-pass:${secret}`);

export async function createHumanPass(secret: string): Promise<string> {
  return new SignJWT({})
    .setProtectedHeader({ alg: "HS256", typ: "JWT" })
    .setAudience(AUDIENCE)
    .setIssuedAt()
    .setExpirationTime(`${HUMAN_PASS_SECONDS}s`)
    .sign(keyOf(secret));
}

export async function verifyHumanPass(token: string | null, secret: string): Promise<boolean> {
  if (!token || token.length > 1024) return false;
  try {
    await jwtVerify(token, keyOf(secret), { algorithms: ["HS256"], audience: AUDIENCE });
    return true;
  } catch {
    return false;
  }
}

/** Asks Cloudflare whether a widget token is valid. Fails closed on any error. */
export async function verifyTurnstileToken(
  token: string,
  ip: string | null,
  secret: string,
  fetchImpl: typeof fetch = fetch
): Promise<boolean> {
  if (!token || token.length > 2048) return false;
  try {
    const form = new URLSearchParams({ secret, response: token });
    if (ip && ip !== "unknown") form.set("remoteip", ip);
    const res = await fetchImpl(SITEVERIFY_URL, { method: "POST", body: form, signal: AbortSignal.timeout(5000) });
    if (!res.ok) return false;
    const data = (await res.json()) as { success?: unknown };
    return data.success === true;
  } catch {
    return false;
  }
}

export type HumanCheck = { ok: true; setCookie?: string } | { ok: false };

/** Passes with a valid human-pass cookie, or a valid widget token (then issues a cookie). */
export async function checkHuman(request: Request, token: string | undefined, ip: string, cfg: TurnstileConfig, fetchImpl: typeof fetch = fetch): Promise<HumanCheck> {
  if (await verifyHumanPass(readCookie(request, HUMAN_COOKIE), cfg.secret)) return { ok: true };
  if (!token || !(await verifyTurnstileToken(token, ip, cfg.secret, fetchImpl))) return { ok: false };
  const pass = await createHumanPass(cfg.secret);
  return {
    ok: true,
    setCookie: `${HUMAN_COOKIE}=${pass}; Path=/api/jackpots; Max-Age=${HUMAN_PASS_SECONDS}; HttpOnly; Secure; SameSite=Strict`,
  };
}
