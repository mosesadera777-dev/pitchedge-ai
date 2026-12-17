import { NextResponse } from "next/server";
import { getDb, isDatabaseConfigured, isSchemaMissingError } from "@/src/lib/db";
import {
  computeTrackRecord,
  isPredictionResult,
  netUnitsFor,
  normalizeRow,
  parseNewPrediction,
} from "@/src/lib/track-record";

const NO_STORE = { "Cache-Control": "no-store" };

function json(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: NO_STORE });
}

function notConfigured() {
  return json(
    { configured: false, error: "DATABASE_URL is not configured. Track record is disabled." },
    503
  );
}

function dbError(err: unknown, action: string) {
  console.error(`[history] ${action} failed:`, err);
  if (isSchemaMissingError(err)) {
    return json({ error: "Database schema is out of date. Run db/schema.sql against your database." }, 503);
  }
  return json({ error: `Failed to ${action}.` }, 500);
}

async function readBody(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    return undefined;
  }
}

function parseId(v: unknown): number | null {
  const id = Number(v);
  return Number.isInteger(id) && id > 0 ? id : null;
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
  if (!isDatabaseConfigured()) return notConfigured();
  const parsed = parseNewPrediction(await readBody(request));
  if (!parsed.ok) return json({ error: "Invalid prediction", details: parsed.errors }, 400);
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
    if (inserted.length === 0) {
      return json({ error: "This match is already in your track record." }, 409);
    }
    return json({ saved: normalizeRow(inserted[0]) }, 201);
  } catch (err) {
    return dbError(err, "save prediction");
  }
}

export async function PATCH(request: Request) {
  if (!isDatabaseConfigured()) return notConfigured();
  const body = (await readBody(request)) as Record<string, unknown> | undefined;
  const id = parseId(body?.id);
  const result = body?.result;
  if (!id || !isPredictionResult(result)) {
    return json({ error: "Body must include a numeric id and result of PENDING, WON, LOST or VOID." }, 400);
  }

  try {
    const sql = getDb();
    const existing = await sql`SELECT odds, stake_units FROM predictions WHERE id = ${id}`;
    if (existing.length === 0) return json({ error: "Prediction not found." }, 404);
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
  if (!isDatabaseConfigured()) return notConfigured();
  const id = parseId(new URL(request.url).searchParams.get("id"));
  if (!id) return json({ error: "Query parameter id is required." }, 400);
  try {
    const deleted = await getDb()`DELETE FROM predictions WHERE id = ${id} RETURNING id`;
    if (deleted.length === 0) return json({ error: "Prediction not found." }, 404);
    return json({ deleted: id });
  } catch (err) {
    return dbError(err, "delete prediction");
  }
}
