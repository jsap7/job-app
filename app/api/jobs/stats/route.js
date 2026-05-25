import { Database } from "bun:sqlite";
import { join } from "path";
import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const DB_PATH = join(process.cwd(), "data", "meerko.db");
const db = new Database(DB_PATH, { readonly: true });

export function GET() {
  try {
    const total = db.prepare("SELECT COUNT(*) AS n FROM jobs").get().n;
    const relevant = db.prepare("SELECT COUNT(*) AS n FROM jobs WHERE relevant = 1").get().n;
    const companies = db
      .prepare("SELECT COUNT(DISTINCT company_id) AS n FROM jobs")
      .get().n;
    const lastFetchedAt = db
      .prepare("SELECT MAX(fetched_at) AS ts FROM jobs")
      .get().ts;
    const sectors = db
      .prepare(
        `SELECT DISTINCT c.sector
         FROM jobs j
         JOIN companies c ON j.company_id = c.id
         WHERE c.sector IS NOT NULL
         ORDER BY c.sector`
      )
      .all()
      .map((r) => r.sector);

    return NextResponse.json({ total, relevant, companies, lastFetchedAt, sectors });
  } catch {
    return NextResponse.json({ total: 0, relevant: 0, companies: 0, lastFetchedAt: null, sectors: [] });
  }
}
