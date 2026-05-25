import { Database } from "bun:sqlite";
import { join } from "path";
import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const DB_PATH = join(process.cwd(), "data", "meerko.db");

export async function GET() {
  let db;
  try {
    db = new Database(DB_PATH, { readonly: true });
  } catch {
    return NextResponse.json({ error: "Database error" }, { status: 500 });
  }

  const rows = db
    .prepare(
      `SELECT * FROM match_results ORDER BY score DESC, saved_at DESC`,
    )
    .all();

  const results = rows.map((r) => ({
    ...r,
    pros: r.pros ? JSON.parse(r.pros) : [],
    cons: r.cons ? JSON.parse(r.cons) : [],
    scored_without_description: !!r.scored_without_description,
    scope: r.scope ? JSON.parse(r.scope) : null,
  }));

  return NextResponse.json({ results });
}

export async function POST(req) {
  let body;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const { results = [], scope = null } = body;
  if (!results.length) {
    return NextResponse.json({ error: "results required" }, { status: 400 });
  }

  let db;
  try {
    db = new Database(DB_PATH);
  } catch {
    return NextResponse.json({ error: "Database error" }, { status: 500 });
  }

  const now = new Date().toISOString();
  const scopeJson = scope ? JSON.stringify(scope) : null;

  const stmt = db.prepare(`
    INSERT INTO match_results
      (id, job_id, title, company, sector, department, seniority, url,
       score, summary, pros, cons, scored_without_description, scope, saved_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      score = excluded.score,
      summary = excluded.summary,
      pros = excluded.pros,
      cons = excluded.cons,
      scored_without_description = excluded.scored_without_description,
      scope = excluded.scope,
      saved_at = excluded.saved_at
  `);

  let saved = 0;
  for (const r of results) {
    try {
      stmt.run(
        r.id,
        r.id,
        r.title ?? null,
        r.company ?? null,
        r.sector ?? null,
        r.department ?? null,
        r.seniority ?? null,
        r.url ?? null,
        r.score,
        r.summary ?? null,
        JSON.stringify(r.pros ?? []),
        JSON.stringify(r.cons ?? []),
        r.scored_without_description ? 1 : 0,
        scopeJson,
        now,
      );
      saved++;
    } catch {
      // skip individual failures
    }
  }

  return NextResponse.json({ saved });
}

export async function DELETE() {
  let db;
  try {
    db = new Database(DB_PATH);
    db.run("DELETE FROM match_results");
    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ error: "Database error" }, { status: 500 });
  }
}
