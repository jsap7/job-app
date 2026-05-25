import { Database } from "bun:sqlite";
import { join } from "path";
import { writeFileSync } from "fs";
import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const DB_PATH = join(process.cwd(), "data", "meerko.db");
const CANDIDATES_PATH = join(process.cwd(), "data", "candidates.json");

export async function POST(req) {
  let scope;
  try {
    scope = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  try {
    const db = new Database(DB_PATH, { readonly: true });

    let where = ["j.relevant = 1"];
    let params = [];

    if (scope.sectors?.length) {
      where.push(`c.sector IN (${scope.sectors.map(() => "?").join(",")})`);
      params.push(...scope.sectors);
    }

    if (scope.excludedSectors?.length) {
      where.push(`c.sector NOT IN (${scope.excludedSectors.map(() => "?").join(",")})`);
      params.push(...scope.excludedSectors);
    }

    if (scope.excludedCompanies?.length) {
      where.push(`j.company_id NOT IN (${scope.excludedCompanies.map(() => "?").join(",")})`);
      params.push(...scope.excludedCompanies);
    }

    if (!scope.openToAnyCompany && scope.targetCompanies?.length) {
      where.push(`j.company_id IN (${scope.targetCompanies.map(() => "?").join(",")})`);
      params.push(...scope.targetCompanies);
    }

    if (scope.roles?.length) {
      const roleClauses = scope.roles.map(() => "LOWER(SUBSTR(j.title, 1, 60)) LIKE ?");
      where.push(`(${roleClauses.join(" OR ")})`);
      params.push(...scope.roles.map((r) => `%${r.toLowerCase()}%`));
    }

    // snapshot before seniority for staged logging
    const baseWhere = where.join(" AND ");
    const baseParams = [...params];

    // always exclude internships / co-ops
    const INTERN_KEYWORDS = ["intern", "internship", "co-op", "coop", "apprentice"];
    const internExcludes = INTERN_KEYWORDS.map(() => "LOWER(j.title) NOT LIKE ?");
    where.push(`(${internExcludes.join(" AND ")})`);
    params.push(...INTERN_KEYWORDS.map((kw) => `%${kw}%`));

    // strict title seniority exclusion
    const SENIOR_KEYWORDS = ["senior", " sr ", "sr.", "staff ", "principal", "lead ", "director", "vp ", "vice president", "head of", " manager", "architect", "distinguished", "fellow", "partner"];
    const MID_EXCLUDE = ["staff ", "principal", "director", "vp ", "vice president", "head of", "distinguished", "fellow", "partner"];
    const SENIOR_EXCLUDE = ["director", "vp ", "vice president", "head of", "distinguished", "fellow", "partner"];

    if (scope.seniority?.length) {
      const levels = scope.seniority.map((s) => s.toLowerCase());

      let excludeKeywords = [];
      if (levels.includes("entry") || levels.includes("junior")) {
        excludeKeywords = SENIOR_KEYWORDS;
      } else if (levels.includes("mid")) {
        excludeKeywords = MID_EXCLUDE;
      } else if (levels.includes("senior")) {
        excludeKeywords = SENIOR_EXCLUDE;
      }

      if (excludeKeywords.length) {
        const titleExcludes = excludeKeywords.map(() => "LOWER(j.title) NOT LIKE ?");
        where.push(`(${titleExcludes.join(" AND ")})`);
        params.push(...excludeKeywords.map((kw) => `%${kw}%`));
      }
    }

    const whereClause = where.join(" AND ");

    const { count: beforeSeniorityCount } = db
      .prepare(`SELECT COUNT(*) as count FROM jobs j JOIN companies c ON j.company_id = c.id WHERE ${baseWhere}`)
      .get(...baseParams);
    console.log(`[candidates] After sector/role filter: ${beforeSeniorityCount}`);

    const jobs = db
      .prepare(`SELECT j.id FROM jobs j JOIN companies c ON j.company_id = c.id WHERE ${whereClause}`)
      .all(...params);

    const bySector = db
      .prepare(
        `SELECT c.sector, COUNT(*) as count
         FROM jobs j JOIN companies c ON j.company_id = c.id
         WHERE ${whereClause} AND c.sector IS NOT NULL
         GROUP BY c.sector ORDER BY count DESC`
      )
      .all(...params);

    const byCompany = db
      .prepare(
        `SELECT c.id, c.name, COUNT(*) as count
         FROM jobs j JOIN companies c ON j.company_id = c.id
         WHERE ${whereClause}
         GROUP BY c.id, c.name ORDER BY count DESC LIMIT 20`
      )
      .all(...params);

    const { companyCount } = db
      .prepare(
        `SELECT COUNT(DISTINCT j.company_id) as companyCount
         FROM jobs j JOIN companies c ON j.company_id = c.id
         WHERE ${whereClause}`
      )
      .get(...params);

    const jobIds = jobs.map((j) => j.id);
    console.log(`[candidates] After seniority filter: ${jobIds.length}`);

    writeFileSync(
      CANDIDATES_PATH,
      JSON.stringify({ jobIds, total: jobIds.length, generatedAt: new Date().toISOString() }, null, 2)
    );

    const result = { total: jobIds.length, jobIds, bySector, byCompany, companyCount };

    if (jobIds.length > 800) result.warning = "broad";
    else if (jobIds.length === 0) result.warning = "empty";

    return NextResponse.json(result);
  } catch (err) {
    console.error("[candidates]", err);
    return NextResponse.json({ error: "Database error." }, { status: 500 });
  }
}
