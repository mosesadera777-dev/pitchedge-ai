import { NextResponse } from "next/server";
import { getDb } from "../../../src/lib/db";

export async function GET() {
  try {
    const sql = getDb();
    const rows = await sql`
      SELECT * FROM predictions
      ORDER BY created_at DESC
      LIMIT 50
    `;
    return NextResponse.json({ predictions: rows });
  } catch {
    return NextResponse.json(
      { predictions: [], error: "Could not load Neon predictions" },
      { status: 500 }
    );
  }
}

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const sql = getDb();

    const inserted = await sql`
      INSERT INTO predictions (
        match_label,
        league,
        tier,
        ai_assessment,
        odds,
        stake_units,
        confidence
      )
      VALUES (
        ${body.match_label},
        ${body.league},
        ${body.tier},
        ${body.ai_assessment},
        ${body.odds},
        ${body.stake_units},
        ${body.confidence}
      )
      RETURNING *
    `;

    return NextResponse.json({ saved: inserted[0] });
  } catch {
    return NextResponse.json(
      { error: "Failed to save prediction to Neon" },
      { status: 500 }
    );
  }
}

export async function PATCH(request: Request) {
  try {
    const body = await request.json();
    const sql = getDb();

    const updated = await sql`
      UPDATE predictions
      SET
        result = ${body.result},
        net_units = ${body.net_units}
      WHERE id = ${body.id}
      RETURNING *
    `;

    return NextResponse.json({ updated: updated[0] });
  } catch {
    return NextResponse.json(
      { error: "Failed to update prediction result" },
      { status: 500 }
    );
  }
}
