import "server-only";
import { neon, type NeonQueryFunction } from "@neondatabase/serverless";

let client: NeonQueryFunction<false, false> | null = null;

export function isDatabaseConfigured(): boolean {
  return Boolean(process.env.DATABASE_URL?.trim());
}

export function getDb(): NeonQueryFunction<false, false> {
  const url = process.env.DATABASE_URL?.trim();
  if (!url) throw new Error("DATABASE_URL is not configured");
  client ??= neon(url);
  return client;
}

/** Postgres error codes that mean db/schema.sql has not been applied yet. */
export function isSchemaMissingError(err: unknown): boolean {
  const code = (err as { code?: string } | null)?.code;
  if (code === "42P01" /* undefined_table */ || code === "42703" /* undefined_column */) return true;
  // Some driver errors carry no code; fall back to Postgres's own wording.
  const message = err instanceof Error ? err.message : "";
  return !code && /\b(relation|column) "[^"]+" does not exist\b/.test(message);
}
