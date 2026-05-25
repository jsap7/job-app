import { Database } from "bun:sqlite";
import { join } from "path";
import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const DB_PATH = join(process.cwd(), "data", "meerko.db");
const db = new Database(DB_PATH, { readonly: true });

function rowToJob(row) {
  return {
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
    source: row.source,
    postedAt: row.posted_at,
    fetchedAt: row.fetched_at,
    company: row.company_name
      ? {
          id: row.company_id,
          name: row.company_name,
          logo: row.company_logo,
          sector: row.company_sector,
          domain: row.company_domain,
        }
      : null,
  };
}

export function GET(request) {
  try {
    const params = request.nextUrl.searchParams;
    const company = params.get("company")?.trim().toLowerCase() || null;
    const relevant = params.get("relevant") || null;
    const sector = params.get("sector")?.trim().toLowerCase() || null;
    const search = params.get("search")?.trim().toLowerCase() || null;
    const remote = params.get("remote")?.trim().toLowerCase() || null;
    const limit = Math.min(parseInt(params.get("limit") || "100", 10), 1000);
    const offset = parseInt(params.get("offset") || "0", 10);

    const conditions = [];
    const bindings = [];

    if (company) {
      conditions.push("j.company_id = ?");
      bindings.push(company);
    }
    if (relevant === "true") {
      conditions.push("j.relevant = 1");
    } else if (relevant === "false") {
      conditions.push("j.relevant = 0");
    }
    if (sector) {
      conditions.push("lower(c.sector) = ?");
      bindings.push(sector);
    }
    if (search) {
      conditions.push("lower(j.title) LIKE ?");
      bindings.push(`%${search}%`);
    }
    if (remote === "remote") {
      conditions.push("j.remote = 'remote'");
    }

    const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
    const sql = `
      SELECT j.*,
             c.name   AS company_name,
             c.logo   AS company_logo,
             c.sector AS company_sector,
             c.domain AS company_domain
      FROM jobs j
      LEFT JOIN companies c ON j.company_id = c.id
      ${where}
      ORDER BY j.fetched_at DESC
      LIMIT ? OFFSET ?
    `;

    bindings.push(limit, offset);
    const rows = db.prepare(sql).all(...bindings);
    return NextResponse.json(rows.map(rowToJob));
  } catch {
    return NextResponse.json([], { status: 500 });
  }
}
