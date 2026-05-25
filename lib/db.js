import { Database } from "bun:sqlite";
import { join } from "path";

const DB_PATH = join(process.cwd(), "data", "meerko.db");

let _db = null;
export function getDb() {
  if (!_db) _db = new Database(DB_PATH);
  return _db;
}

let _rdb = null;
export function getReadonlyDb() {
  if (!_rdb) _rdb = new Database(DB_PATH, { readonly: true });
  return _rdb;
}

// ── Inference ──────────────────────────────────────────────────────────────

const RELEVANT_1 = [
  "engineer", "developer", "software", "data", "ml", "ai", "research",
  "product manager", "designer", "ux", "ui", "devops", "platform",
  "infrastructure", "security", "architect", "analyst", "scientist",
  "technical", "fullstack", "frontend", "backend", "mobile", "ios",
  "android", "cloud", "sre", "qa", "analytics", "tpm", "program manager",
  "machine learning",
];

const RELEVANT_0 = [
  "cashier", "associate", "crew member", "driver", "delivery",
  "store manager", "shift lead", "barista", "server", "cook",
  "custodian", "warehouse", "forklift", "stocker", "pharmacist",
  "nurse", "sales representative", "account executive", "recruiter",
  "hr", "legal counsel", "accountant", "real estate", "truck",
];

export function inferSeniority(title) {
  const t = title.toLowerCase();
  if (t.includes("intern")) return "entry";
  if (t.includes("director") || t.includes(" vp ") || t.includes("vice president") || t.includes("head of")) return "director";
  if (t.includes("principal")) return "principal";
  if (t.includes("staff")) return "staff";
  if (t.includes("senior") || t.includes(" sr ") || t.includes("sr.") || t.includes("lead")) return "senior";
  if (t.includes("junior") || t.includes(" jr ") || t.includes("jr.") || t.includes("entry level") || t.includes("associate")) return "entry";
  return "mid";
}

export function inferJobType(title) {
  const t = title.toLowerCase();
  if (t.includes("intern")) return "internship";
  if (t.includes("contract")) return "contract";
  return "full_time";
}

export function inferRelevance(title) {
  const t = title.toLowerCase();
  const is1 = RELEVANT_1.some((kw) => t.includes(kw));
  if (is1) {
    const is0 = RELEVANT_0.some((kw) => t.includes(kw));
    return is0 ? 0 : 1;
  }
  return RELEVANT_0.some((kw) => t.includes(kw)) ? 0 : null;
}

export function remoteToText(raw) {
  if (raw === true) return "remote";
  if (raw === false) return "onsite";
  return null;
}

// ── Write helpers ──────────────────────────────────────────────────────────

export function upsertJob(job) {
  const db = getDb();
  db.prepare(`
    INSERT OR REPLACE INTO jobs
      (id, company_id, title, url, location, department, remote, job_type,
       seniority, relevant, source, posted_at, fetched_at)
    VALUES
      ($id, $company_id, $title, $url, $location, $department, $remote, $job_type,
       $seniority, $relevant, $source, $posted_at, $fetched_at)
  `).run({
    $id: job.id,
    $company_id: job.companyId ?? job.company_id,
    $title: job.title,
    $url: job.url,
    $location: job.location ?? null,
    $department: job.department ?? null,
    $remote: remoteToText(job.remote),
    $job_type: job.jobType ?? inferJobType(job.title),
    $seniority: job.seniority ?? inferSeniority(job.title),
    $relevant: job.relevant ?? inferRelevance(job.title),
    $source: job.source ?? null,
    $posted_at: job.postedAt ?? job.posted_at ?? null,
    $fetched_at: job.fetchedAt ?? job.fetched_at ?? null,
  });
}

export function upsertCompany(company) {
  const db = getDb();
  db.prepare(`
    INSERT OR REPLACE INTO companies
      (id, name, domain, sector, stage, website, logo, headquarters, founded,
       employees, description, ats, ats_slug, careers_url, updated_at)
    VALUES
      ($id, $name, $domain, $sector, $stage, $website, $logo, $headquarters,
       $founded, $employees, $description, $ats, $ats_slug, $careers_url, datetime('now'))
  `).run({
    $id: company.id,
    $name: company.name,
    $domain: company.logoDomain ?? company.domain ?? null,
    $sector: company.sector ?? null,
    $stage: company.stage ?? null,
    $website: company.website ?? null,
    $logo: company.logo ?? null,
    $headquarters: company.hq ?? company.headquarters ?? null,
    $founded: company.founded ?? null,
    $employees: company.size ?? company.employees ?? null,
    $description: company.description ?? null,
    $ats: company.ats ?? null,
    $ats_slug: company.atsSlug ?? company.ats_slug ?? null,
    $careers_url: company.careersUrl ?? company.careers_url ?? null,
  });
}

export function appendScrapeRun(run) {
  const db = getDb();
  db.prepare(`
    INSERT INTO scrape_runs
      (script, type, companies_covered, jobs_added, jobs_removed, errors, duration_ms, ran_at)
    VALUES
      ($script, $type, $companies_covered, $jobs_added, $jobs_removed, $errors, $duration_ms, $ran_at)
  `).run({
    $script: run.script ?? run.source ?? "unknown",
    $type: run.type ?? null,
    $companies_covered: run.companiesCovered ?? run.companies_covered ?? 0,
    $jobs_added: run.jobsAdded ?? run.jobs_added ?? 0,
    $jobs_removed: run.jobsRemoved ?? run.jobs_removed ?? 0,
    $errors: run.errors ? JSON.stringify(run.errors) : null,
    $duration_ms: run.durationMs ?? run.duration_ms ?? null,
    $ran_at: run.ranAt ?? run.ran_at ?? new Date().toISOString(),
  });
}
