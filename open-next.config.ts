import { defineCloudflareConfig } from "@opennextjs/cloudflare";

/**
 * OpenNext adapter config for Cloudflare Workers.
 *
 * No incremental cache is configured: every page renders per request (required for the
 * per-request CSP nonce) and football-data.org responses are cached in-process by
 * src/lib/football-data.ts. To add persistent caching later, see
 * https://opennext.js.org/cloudflare/caching (R2 incremental cache).
 */
export default defineCloudflareConfig({});
