import { Database } from "bun:sqlite";
import { join } from "path";
import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const DB_PATH = join(process.cwd(), "data", "meerko.db");
const db = new Database(DB_PATH, { readonly: true });

const stmt = db.prepare(`
  SELECT j.*,
         c.name        AS company_name,
         c.logo        AS company_logo,
         c.sector      AS company_sector,
         c.website     AS company_website,
         c.stage       AS company_stage,
         c.careers_url AS company_careers_url
  FROM jobs j
  LEFT JOIN companies c ON j.company_id = c.id
  WHERE j.id = ?
`);

export function GET(_request, { params }) {
  try {
    const row = stmt.get(params.id);
    if (!row) return NextResponse.json({ error: "Not found" }, { status: 404 });

    return NextResponse.json({
      id: row.id,
      companyId: row.company_id,
      title: row.title,
      url: row.url,
      location: row.location,
      department: row.department,
      remote: row.remote === "remote" ? true : row.remote === "onsite" ? false : null,
      jobType: row.job_type,
      seniority: row.seniority,
      salaryMin: row.salary_min,
      salaryMax: row.salary_max,
      relevant: row.relevant,
      description: row.description,
      requirements: row.requirements,
      source: row.source,
      postedAt: row.posted_at,
      fetchedAt: row.fetched_at,
      company: row.company_name
        ? {
            id: row.company_id,
            name: row.company_name,
            logo: row.company_logo,
            sector: row.company_sector,
            website: row.company_website,
            stage: row.company_stage,
            careersUrl: row.company_careers_url,
          }
        : null,
    });
  } catch {
    return NextResponse.json({ error: "Internal error" }, { status: 500 });
  }
}
