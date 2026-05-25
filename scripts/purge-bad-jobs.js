import { readFileSync, writeFileSync } from "fs";
import { join, dirname } from "path";
import { fileURLToPath } from "url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const dataDir = join(__dirname, "../data");

const PURGE_IDS = new Set([
  "stripe", "brex", "citi", "paypal", "two-sigma", "oracle", "intel",
  "bcg", "bain", "best-buy", "gap", "etsy", "toast", "epic-games",
  "northrop-grumman", "l3harris", "fanatics", "canva", "miro", "asana",
  "pagerduty", "atlassian", "new-york-times", "genius-sports",
  "epic-systems", "progressive", "sentinelone",
]);

// ── Load ───────────────────────────────────────────────────────────────────

const jobs = JSON.parse(readFileSync(join(dataDir, "jobs.json"), "utf8"));
const companies = JSON.parse(readFileSync(join(dataDir, "companies.json"), "utf8"));
const scrapeReport = JSON.parse(readFileSync(join(dataDir, "scrape-report.json"), "utf8"));

// ── Count jobs per purged company before removal ───────────────────────────

const removedByCompany = {};
for (const id of PURGE_IDS) removedByCompany[id] = 0;

for (const job of jobs) {
  if (PURGE_IDS.has(job.companyId)) {
    removedByCompany[job.companyId]++;
  }
}

// ── Filter jobs ────────────────────────────────────────────────────────────

const cleanedJobs = jobs.filter((job) => !PURGE_IDS.has(job.companyId));
const totalRemoved = jobs.length - cleanedJobs.length;

// ── Log per company ────────────────────────────────────────────────────────

console.log("Purging broken scrapes:");
for (const [id, count] of Object.entries(removedByCompany).sort((a, b) => b[1] - a[1])) {
  const name = companies.find((c) => c.id === id)?.name ?? id;
  console.log(`  ${name.padEnd(22)} removed ${count} job(s)`);
}

// ── Update companies.json — set jobCount: 0 for purged companies ───────────

const updatedCompanies = companies.map((company) => {
  if (PURGE_IDS.has(company.id)) {
    return { ...company, jobCount: 0 };
  }
  return company;
});

// ── Append purge run to scrape-report.json ─────────────────────────────────

const purgeEntry = {
  generatedAt: new Date().toISOString(),
  type: "purge_bad_jobs",
  summary: {
    companiesPurged: PURGE_IDS.size,
    jobsRemoved: totalRemoved,
    jobsRemaining: cleanedJobs.length,
  },
  companies: Object.entries(removedByCompany).map(([id, jobsRemoved]) => ({
    id,
    name: companies.find((c) => c.id === id)?.name ?? id,
    jobsRemoved,
    reason: "suspiciously low job count — broken scrape",
  })),
};

scrapeReport.push(purgeEntry);

// ── Write ──────────────────────────────────────────────────────────────────

writeFileSync(join(dataDir, "jobs.json"), JSON.stringify(cleanedJobs, null, 2));
writeFileSync(join(dataDir, "companies.json"), JSON.stringify(updatedCompanies, null, 2));
writeFileSync(join(dataDir, "scrape-report.json"), JSON.stringify(scrapeReport, null, 2));

// ── Final summary ──────────────────────────────────────────────────────────

console.log("");
console.log("Done.");
console.log(`  Jobs removed:    ${totalRemoved}`);
console.log(`  Jobs remaining:  ${cleanedJobs.length.toLocaleString()}`);
console.log(`  data/jobs.json, data/companies.json, data/scrape-report.json updated`);
