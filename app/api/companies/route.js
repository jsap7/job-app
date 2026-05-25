import { Database } from "bun:sqlite";
import { join } from "path";
import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const DB_PATH = join(process.cwd(), "data", "meerko.db");
const db = new Database(DB_PATH, { readonly: true });

function rowToCompany(row) {
  return {
    id: row.id,
    name: row.name,
    logo: row.logo,
    website: row.website,
    hq: row.headquarters,
    founded: row.founded,
    size: row.employees,
    description: row.description,
    stage: row.stage,
    domains: [],
    sector: row.sector,
    careersUrl: row.careers_url,
    ats: row.ats,
    atsSlug: row.ats_slug,
    logoDomain: row.domain,
    jobCount: row.job_count,
  };
}

export function GET() {
  try {
    const rows = db
      .prepare("SELECT * FROM companies WHERE name IS NOT NULL ORDER BY name ASC")
      .all();
    return NextResponse.json(rows.map(rowToCompany));
  } catch {
    return NextResponse.json([], { status: 500 });
  }
}
