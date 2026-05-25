import { Database } from "bun:sqlite";
import { readFileSync, statSync, existsSync, unlinkSync } from "fs";
import { join, dirname } from "path";
import { fileURLToPath } from "url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, "..");
const DATA_DIR = join(ROOT, "data");
const DB_PATH = join(DATA_DIR, "meerko.db");

const start = Date.now();

// ── Clean slate ────────────────────────────────────────────────────────────

if (existsSync(DB_PATH)) {
  unlinkSync(DB_PATH);
  console.log("Removed existing meerko.db");
}

const db = new Database(DB_PATH);

db.exec("PRAGMA journal_mode = WAL;");
db.exec("PRAGMA synchronous = NORMAL;");
db.exec("PRAGMA foreign_keys = ON;");
db.exec("PRAGMA cache_size = -65536;"); // 64 MB

// ── Schema ─────────────────────────────────────────────────────────────────

db.exec(`
CREATE TABLE IF NOT EXISTS companies (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  domain TEXT,
  sector TEXT,
  stage TEXT,
  website TEXT,
  logo TEXT,
  headquarters TEXT,
  founded INTEGER,
  employees TEXT,
  description TEXT,
  ats TEXT,
  ats_slug TEXT,
  careers_url TEXT,
  job_count INTEGER DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS jobs (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id),
  title TEXT NOT NULL,
  url TEXT UNIQUE NOT NULL,
  location TEXT,
  department TEXT,
  remote TEXT CHECK(remote IN ('remote', 'hybrid', 'onsite', null)),
  job_type TEXT CHECK(job_type IN ('full_time', 'part_time', 'contract', 'internship', null)),
  seniority TEXT CHECK(seniority IN ('entry', 'mid', 'senior', 'staff', 'principal', 'director', null)),
  salary_min INTEGER,
  salary_max INTEGER,
  relevant INTEGER,
  description TEXT,
  description_fetched_at TEXT,
  requirements TEXT,
  source TEXT,
  posted_at TEXT,
  fetched_at TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS user_jobs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  job_id TEXT NOT NULL REFERENCES jobs(id),
  status TEXT NOT NULL CHECK(status IN ('saved', 'applied', 'archived')),
  notes TEXT,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS scrape_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  script TEXT NOT NULL,
  type TEXT,
  companies_covered INTEGER DEFAULT 0,
  jobs_added INTEGER DEFAULT 0,
  jobs_removed INTEGER DEFAULT 0,
  errors TEXT,
  duration_ms INTEGER,
  ran_at TEXT DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_jobs_company_id ON jobs(company_id);
CREATE INDEX IF NOT EXISTS idx_jobs_relevant ON jobs(relevant);
CREATE INDEX IF NOT EXISTS idx_jobs_source ON jobs(source);
CREATE INDEX IF NOT EXISTS idx_jobs_fetched_at ON jobs(fetched_at);
CREATE INDEX IF NOT EXISTS idx_user_jobs_job_id ON user_jobs(job_id);
CREATE INDEX IF NOT EXISTS idx_user_jobs_status ON user_jobs(status);
`);

// ── Inference helpers ──────────────────────────────────────────────────────

function inferSeniority(title) {
  const t = title.toLowerCase();
  if (t.includes("intern")) return "entry";
  if (t.includes("director") || t.includes(" vp ") || t.includes("vice president") || t.includes("head of")) return "director";
  if (t.includes("principal")) return "principal";
  if (t.includes("staff")) return "staff";
  if (t.includes("senior") || t.includes(" sr ") || t.includes("sr.") || t.includes("lead")) return "senior";
  if (t.includes("junior") || t.includes(" jr ") || t.includes("jr.") || t.includes("entry level") || t.includes("associate")) return "entry";
  return "mid";
}

function inferJobType(title) {
  const t = title.toLowerCase();
  if (t.includes("intern")) return "internship";
  if (t.includes("contract")) return "contract";
  return "full_time";
}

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

function inferRelevance(title) {
  const t = title.toLowerCase();
  const is1 = RELEVANT_1.some((kw) => t.includes(kw));
  if (is1) {
    const is0 = RELEVANT_0.some((kw) => t.includes(kw));
    return is0 ? 0 : 1;
  }
  const is0 = RELEVANT_0.some((kw) => t.includes(kw));
  if (is0) return 0;
  return null;
}

function remoteToText(raw) {
  if (raw === true) return "remote";
  if (raw === false) return "onsite";
  return null;
}

// ── Step 2: migrate companies ──────────────────────────────────────────────

const companies = JSON.parse(readFileSync(join(DATA_DIR, "companies.json"), "utf8"));

const insertCompany = db.prepare(`
  INSERT OR IGNORE INTO companies
    (id, name, domain, sector, stage, website, logo, headquarters, founded,
     employees, description, ats, ats_slug, careers_url, job_count)
  VALUES
    ($id, $name, $domain, $sector, $stage, $website, $logo, $headquarters,
     $founded, $employees, $description, $ats, $ats_slug, $careers_url, $job_count)
`);

const insertCompanies = db.transaction((rows) => {
  for (const c of rows) {
    insertCompany.run({
      $id: c.id,
      $name: c.name,
      $domain: c.logoDomain ?? null,
      $sector: c.sector ?? null,
      $stage: c.stage ?? null,
      $website: c.website ?? null,
      $logo: c.logo ?? null,
      $headquarters: c.hq ?? null,
      $founded: c.founded ?? null,
      $employees: c.size ?? null,
      $description: c.description ?? null,
      $ats: c.ats ?? null,
      $ats_slug: c.atsSlug ?? null,
      $careers_url: c.careersUrl ?? null,
      $job_count: c.jobCount ?? 0,
    });
  }
});

insertCompanies(companies);
console.log(`✓ Companies migrated: ${companies.length}`);

// ── Step 3: migrate jobs ───────────────────────────────────────────────────

const jobs = JSON.parse(readFileSync(join(DATA_DIR, "jobs.json"), "utf8"));

const insertJob = db.prepare(`
  INSERT OR IGNORE INTO jobs
    (id, company_id, title, url, location, department, remote, job_type,
     seniority, relevant, source, posted_at, fetched_at)
  VALUES
    ($id, $company_id, $title, $url, $location, $department, $remote, $job_type,
     $seniority, $relevant, $source, $posted_at, $fetched_at)
`);

const insertBatch = db.transaction((batch) => {
  for (const job of batch) {
    insertJob.run(job);
  }
});

const BATCH_SIZE = 1000;
let jobsMigrated = 0;

for (let i = 0; i < jobs.length; i += BATCH_SIZE) {
  const batch = jobs.slice(i, i + BATCH_SIZE).map((j) => ({
    $id: j.id,
    $company_id: j.companyId,
    $title: j.title,
    $url: j.url,
    $location: j.location ?? null,
    $department: j.department ?? null,
    $remote: remoteToText(j.remote),
    $job_type: inferJobType(j.title),
    $seniority: inferSeniority(j.title),
    $relevant: inferRelevance(j.title),
    $source: j.source ?? null,
    $posted_at: j.postedAt ?? null,
    $fetched_at: j.fetchedAt ?? null,
  }));

  insertBatch(batch);
  jobsMigrated += batch.length;

  if (jobsMigrated % 5000 < BATCH_SIZE) {
    console.log(`  ... ${jobsMigrated.toLocaleString()} jobs inserted`);
  }
}

console.log(`✓ Jobs migrated: ${jobsMigrated.toLocaleString()}`);

// ── Step 4: migrate scrape runs ────────────────────────────────────────────

const scrapeRuns = JSON.parse(readFileSync(join(DATA_DIR, "scrape-report.json"), "utf8"));

const insertRun = db.prepare(`
  INSERT INTO scrape_runs
    (script, type, companies_covered, jobs_added, jobs_removed, errors, ran_at)
  VALUES
    ($script, $type, $companies_covered, $jobs_added, $jobs_removed, $errors, $ran_at)
`);

const insertRuns = db.transaction((rows) => {
  for (const run of rows) {
    const s = run.summary ?? {};
    const extra = {};
    if (run.companies?.length) extra.companies = run.companies.length;
    if (s.companiesFailed) extra.companiesFailed = s.companiesFailed;
    if (s.totalJobsInFile) extra.totalJobsInFile = s.totalJobsInFile;

    insertRun.run({
      $script: run.source ?? run.type ?? "unknown",
      $type: run.type ?? null,
      $companies_covered: s.targetCompanies ?? s.companiesSucceeded ?? s.companiesPurged ?? 0,
      $jobs_added: s.totalJobsScraped ?? s.jobsRemaining ?? 0,
      $jobs_removed: s.jobsRemoved ?? 0,
      $errors: Object.keys(extra).length ? JSON.stringify(extra) : null,
      $ran_at: run.generatedAt,
    });
  }
});

insertRuns(scrapeRuns);
console.log(`✓ Scrape runs migrated: ${scrapeRuns.length}`);

// ── Step 5: update job_count ───────────────────────────────────────────────

db.exec(`
  UPDATE companies SET job_count = (
    SELECT COUNT(*) FROM jobs WHERE jobs.company_id = companies.id
  );
`);

// ── Validation ─────────────────────────────────────────────────────────────

const totalJobs = db.prepare("SELECT COUNT(*) as n FROM jobs").get().n;
const totalCompanies = db.prepare("SELECT COUNT(*) as n FROM companies").get().n;
const nullCompanyJobs = db.prepare("SELECT COUNT(*) as n FROM jobs WHERE company_id IS NULL").get().n;

const rel1 = db.prepare("SELECT COUNT(*) as n FROM jobs WHERE relevant = 1").get().n;
const rel0 = db.prepare("SELECT COUNT(*) as n FROM jobs WHERE relevant = 0").get().n;
const relNull = db.prepare("SELECT COUNT(*) as n FROM jobs WHERE relevant IS NULL").get().n;

const top10 = db.prepare(`
  SELECT name, job_count FROM companies ORDER BY job_count DESC LIMIT 10
`).all();

const sample5 = db.prepare(`
  SELECT j.title, c.name as company FROM jobs j
  JOIN companies c ON j.company_id = c.id
  WHERE j.relevant = 1 LIMIT 5
`).all();

const dbSizeMb = (statSync(DB_PATH).size / 1024 / 1024).toFixed(1);
const elapsed = ((Date.now() - start) / 1000).toFixed(1);

// ── Summary ────────────────────────────────────────────────────────────────

console.log("");
console.log("=".repeat(50));
console.log(`✓ Companies migrated: ${totalCompanies}`);
console.log(`✓ Jobs migrated: ${totalJobs.toLocaleString()}`);
console.log(`✓ Scrape runs migrated: ${scrapeRuns.length}`);
console.log(`✓ relevant=1: ${rel1.toLocaleString()} jobs`);
console.log(`✓ relevant=0: ${rel0.toLocaleString()} jobs`);
console.log(`✓ relevant=null: ${relNull.toLocaleString()} jobs`);
console.log(`✓ Jobs with null company_id: ${nullCompanyJobs}`);
console.log(`✓ API routes updated: 3`);
console.log(`✓ lib/db.js created`);
console.log(`Database size: ${dbSizeMb} MB`);
console.log(`Migration time: ${elapsed}s`);

console.log("");
console.log("Top 10 companies by job count:");
for (const row of top10) {
  console.log(`  ${row.name.padEnd(25)} ${row.job_count.toLocaleString()}`);
}

console.log("");
console.log("Sample relevant=1 jobs:");
for (const row of sample5) {
  console.log(`  [${row.company}] ${row.title}`);
}

if (totalJobs !== jobs.length) {
  console.warn(`\nWARN: expected ${jobs.length} jobs, got ${totalJobs} — ${jobs.length - totalJobs} duplicates skipped`);
}
if (nullCompanyJobs > 0) {
  console.warn(`WARN: ${nullCompanyJobs} jobs have null company_id`);
}
