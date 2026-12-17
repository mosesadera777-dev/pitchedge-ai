import "server-only";
import { SignJWT, jwtVerify } from "jose";

/**
 * Admin session auth built only on Web APIs (jose + Web Crypto), so it runs unchanged
 * on Node.js and on Cloudflare Workers.
 */

export const SESSION_COOKIE = "pe_session";
export const SESSION_TTL_SECONDS = 60 * 60 * 12; // 12 hours
export const MIN_SECRET_LENGTH = 32;

const ISSUER = "pitchedge-ai";
const AUDIENCE = "pitchedge-admin";
const encoder = new TextEncoder();

export interface AuthConfig {
  password: string;
  secret: Uint8Array;
}

/** Returns null (writes disabled — fail closed) unless both secrets are set and strong enough. */
export function getAuthConfig(): AuthConfig | null {
  const password = process.env.ADMIN_PASSWORD;
  const secret = process.env.JWT_SECRET;
  if (!password || !secret || secret.length < MIN_SECRET_LENGTH) return null;
  return { password, secret: encoder.encode(secret) };
}

async function sha256(value: string): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(value)));
}

/**
 * Constant-time string comparison. Both inputs are hashed first so the comparison
 * always runs over 32 bytes, leaking neither content nor length through timing.
 */
export async function timingSafeEqual(a: string, b: string): Promise<boolean> {
  const [ha, hb] = await Promise.all([sha256(a), sha256(b)]);
  let diff = 0;
  for (let i = 0; i < ha.length; i++) diff |= ha[i] ^ hb[i];
  return diff === 0;
}

export async function createSessionToken(secret: Uint8Array): Promise<string> {
  return new SignJWT({ role: "admin" })
    .setProtectedHeader({ alg: "HS256", typ: "JWT" })
    .setIssuer(ISSUER)
    .setAudience(AUDIENCE)
    .setIssuedAt()
    .setExpirationTime(`${SESSION_TTL_SECONDS}s`)
    .sign(secret);
}

export async function verifySessionToken(token: string, secret: Uint8Array): Promise<boolean> {
  try {
    const { payload } = await jwtVerify(token, secret, {
      algorithms: ["HS256"],
      issuer: ISSUER,
      audience: AUDIENCE,
    });
    return payload.role === "admin";
  } catch {
    return false;
  }
}

export function readCookie(request: Request, name: string): string | null {
  const header = request.headers.get("cookie");
  if (!header) return null;
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    if (part.slice(0, idx).trim() === name) {
      const value = part.slice(idx + 1).trim();
      try {
        return decodeURIComponent(value);
      } catch {
        return null;
      }
    }
  }
  return null;
}

export async function isAuthenticated(request: Request, config = getAuthConfig()): Promise<boolean> {
  if (!config) return false;
  const token = readCookie(request, SESSION_COOKIE);
  if (!token || token.length > 2048) return false;
  return verifySessionToken(token, config.secret);
}

export const SESSION_COOKIE_OPTIONS = {
  httpOnly: true,
  secure: true,
  sameSite: "lax" as const,
  path: "/",
};
