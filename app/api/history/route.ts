import { NextResponse } from "next/server";
import { getDb, isDatabaseConfigured, isSchemaMissingError } from "@/src/lib/db";
import { NO_STORE, jsonError, readJsonBody } from "@/src/lib/security";
import {
  computeTrackRecord,
  netUnitsFor,
  normalizeRow,
  parseId,
  parseNewPrediction,
  parseSettlement,
} from "@/src/lib/track-record";
import { guardWrite } from "@/src/lib/write-guard";

const MAX_POST_BYTES = 4 * 1024;
const MAX_PATCH_BYTES = 512;

function json(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: NO_STORE });
}

function notConfigured() {
  return jsonError(503, "Track record storage is not configured.");
}

/** Logs the real error server-side; the client only ever gets a generic message. */
function dbError(err: unknown, action: string) {
  console.error(`[history] ${action} failed:`, err);
  if (isSchemaMissingError(err)) {
    return jsonError(503, "Database schema is out of date. Run db/schema.sql against your database.");
  }
  return jsonError(500, `Failed to ${action}.`);
}

export async function GET() {
  if (!isDatabaseConfigured()) {
    return json({ configured: false, predictions: [], stats: computeTrackRecord([]) });
  }
  try {
    const rows = await getDb()`
      SELECT * FROM predictions ORDER BY created_at DESC LIMIT 200
    `;
    const predictions = rows.map(normalizeRow);
    return json({ configured: true, predictions, stats: computeTrackRecord(predictions) });
  } catch (err) {
    return dbError(err, "load predictions");
  }
}

export async function POST(request: Request) {
  const denied = await guardWrite(request);
  if (denied) return denied;
  if (!isDatabaseConfigured()) return notConfigured();

  const body = await readJsonBody(request, MAX_POST_BYTES);
  if (!body.ok) return body.response;
  const parsed = parseNewPrediction(body.value);
  if (!parsed.ok) return json({ error: "Invalid prediction.", details: parsed.errors }, 400);
  const p = parsed.value;

  try {
    const inserted = await getDb()`
      INSERT INTO predictions
        (match_id, match_label, league, tier, ai_assessment, odds, stake_units, confidence, kickoff)
      VALUES
        (${p.match_id}, ${p.match_label}, ${p.league}, ${p.tier}, ${p.ai_assessment},
         ${p.odds}, ${p.stake_units}, ${p.confidence}, ${p.kickoff})
      ON CONFLICT (match_id) WHERE match_id IS NOT NULL DO NOTHING
      RETURNING *
    `;
    if (inserted.length === 0) return jsonError(409, "This match is already in your track record.");
    return json({ saved: normalizeRow(inserted[0]) }, 201);
  } catch (err) {
    return dbError(err, "save prediction");
  }
}

export async function PATCH(request: Request) {
  const denied = await guardWrite(request);
  if (denied) return denied;
  if (!isDatabaseConfigured()) return notConfigured();

  const body = await readJsonBody(request, MAX_PATCH_BYTES);
  if (!body.ok) return body.response;
  const parsed = parseSettlement(body.value);
  if (!parsed.ok) return jsonError(400, parsed.error);
  const { id, result } = parsed.value;

  try {
    const sql = getDb();
    const existing = await sql`SELECT odds, stake_units FROM predictions WHERE id = ${id}`;
    if (existing.length === 0) return jsonError(404, "Prediction not found.");
    const row = normalizeRow(existing[0]);
    // P/L is always computed server-side from the stored odds and stake.
    const net = netUnitsFor(result, row.odds, row.stake_units);
    const updated = await sql`
      UPDATE predictions
      SET result = ${result},
          net_units = ${net},
          settled_at = ${result === "PENDING" ? null : new Date().toISOString()}
      WHERE id = ${id}
      RETURNING *
    `;
    return json({ updated: normalizeRow(updated[0]) });
  } catch (err) {
    return dbError(err, "update prediction");
  }
}

export async function DELETE(request: Request) {
  const denied = await guardWrite(request);
  if (denied) return denied;
  if (!isDatabaseConfigured()) return notConfigured();

  // DELETE takes no body.
  const declared = Number(request.headers.get("content-length") ?? 0);
  if (declared > 0) return jsonError(413, "DELETE requests must not include a body.");

  const params = new URL(request.url).searchParams;
  if ([...params.keys()].some((k) => k !== "id")) return jsonError(400, "Only the id query parameter is allowed.");
  const id = parseId(params.get("id"));
  if (!id) return jsonError(400, "Query parameter id must be a positive integer.");

  try {
    const deleted = await getDb()`DELETE FROM predictions WHERE id = ${id} RETURNING id`;
    if (deleted.length === 0) return jsonError(404, "Prediction not found.");
    return json({ deleted: id });
  } catch (err) {
    return dbError(err, "delete prediction");
  }
}
