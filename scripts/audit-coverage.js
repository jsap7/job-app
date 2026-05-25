import { readFileSync, writeFileSync } from "fs";
import { join, dirname } from "path";
import { fileURLToPath } from "url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const dataDir = join(__dirname, "../data");

// ── Load data ──────────────────────────────────────────────────────────────

const companies = JSON.parse(readFileSync(join(dataDir, "companies.json"), "utf8"));
const jobs = JSON.parse(readFileSync(join(dataDir, "jobs.json"), "utf8"));
const scrapeRuns = JSON.parse(readFileSync(join(dataDir, "scrape-report.json"), "utf8"));

// ── Build indexes ──────────────────────────────────────────────────────────

// jobs by company
const jobsByCompany = {};
const jobsBySource = {};
const jobUrls = new Map(); // url -> [companyId]

for (const job of jobs) {
  const cid = job.companyId;
  if (!jobsByCompany[cid]) jobsByCompany[cid] = [];
  jobsByCompany[cid].push(job);

  const src = job.source || "unknown";
  jobsBySource[src] = (jobsBySource[src] || 0) + 1;

  if (job.url) {
    if (!jobUrls.has(job.url)) jobUrls.set(job.url, []);
    jobUrls.get(job.url).push(cid);
  }
}

// latest scrape result per company
const latestScrape = {};
for (const run of scrapeRuns) {
  const runAt = run.generatedAt;
  for (const entry of run.companies || []) {
    const prev = latestScrape[entry.id];
    if (!prev || runAt > prev._runAt) {
      latestScrape[entry.id] = { ...entry, _runAt: runAt };
    }
  }
}

// ── Helpers ────────────────────────────────────────────────────────────────

function isLargeCompany(company) {
  return company.size === "1001-5000" || company.size === "5000+";
}

function classifyFailure(company, scrapeEntry) {
  if (!scrapeEntry) return { reason: "never scraped", difficulty: "unknown" };

  const errors = (scrapeEntry.errors || []).join(" ");
  const url = company.careersUrl || "";

  if (/HTTP 403|HTTP 429/.test(errors)) {
    return { reason: "blocked (HTTP 403/429)", difficulty: "hard" };
  }
  if (/Timeout|timeout|net::ERR_CONNECTION|ERR_NAME_NOT_RESOLVED/.test(errors)) {
    return { reason: "JS-rendered or connection refused", difficulty: "hard" };
  }
  if (/all tenant variants failed/.test(errors)) {
    return { reason: "Workday unknown tenant", difficulty: "medium" };
  }
  if (/no slug matched/.test(errors)) {
    return { reason: "wrong or missing ATS slug", difficulty: "easy" };
  }
  if (/no job listings found after rendered/.test(errors)) {
    return { reason: "JS-rendered page — listings not parsed", difficulty: "hard" };
  }
  if (/no job listings found/.test(errors)) {
    if (company.ats === "custom" || !company.ats) {
      return { reason: "custom careers page — no listings extracted", difficulty: "medium" };
    }
    return { reason: "no listings found on careers page", difficulty: "medium" };
  }
  if (/no job listings found after targeted/.test(errors)) {
    return { reason: "targeted API and Playwright both failed", difficulty: "hard" };
  }
  if (/HTTP 404/.test(errors)) {
    return { reason: "careers page returned 404", difficulty: "easy" };
  }
  if (!url) {
    return { reason: "no careers URL recorded", difficulty: "unknown" };
  }
  if (scrapeEntry.jobCount === 0 && !scrapeEntry.succeeded) {
    return { reason: "failed — unknown error", difficulty: "unknown" };
  }
  return { reason: "unknown", difficulty: "unknown" };
}

function sourcesForCompany(companyJobs) {
  const srcs = {};
  for (const j of companyJobs) {
    const s = j.source || "unknown";
    srcs[s] = (srcs[s] || 0) + 1;
  }
  return srcs;
}

// ── Section 1: companies with jobs ────────────────────────────────────────

const companiesWithJobs = [];
const companiesWithoutJobs = [];
const dataQualityIssues = [];

for (const company of companies) {
  const cid = company.id;
  const companyJobs = jobsByCompany[cid] || [];
  const jobCount = companyJobs.length;

  if (jobCount > 0) {
    const sources = sourcesForCompany(companyJobs);
    const entry = {
      id: cid,
      name: company.name,
      sector: company.sector,
      stage: company.stage,
      size: company.size,
      jobCount,
      sources,
      ats: company.ats || null,
      atsSlug: company.atsSlug || null,
      careersUrl: company.careersUrl || null,
    };
    if (isLargeCompany(company) && jobCount < 5) {
      entry.suspiciouslyLow = true;
    }
    companiesWithJobs.push(entry);
  } else {
    const scrapeEntry = latestScrape[cid];
    const { reason, difficulty } = classifyFailure(company, scrapeEntry);
    companiesWithoutJobs.push({
      id: cid,
      name: company.name,
      sector: company.sector,
      stage: company.stage,
      size: company.size,
      careersUrl: company.careersUrl || null,
      ats: company.ats || null,
      atsSlug: company.atsSlug || null,
      lastScrapeAttempt: scrapeEntry?._runAt || null,
      lastScrapeSucceeded: scrapeEntry?.succeeded ?? null,
      lastScrapeJobCount: scrapeEntry?.jobCount ?? null,
      lastErrors: scrapeEntry?.errors?.slice(0, 3) || [],
      likelyFailureReason: reason,
      difficulty,
    });
  }
}

// ── Section 3: data quality issues ────────────────────────────────────────

// suspiciously low counts (large companies with < 5 jobs)
const suspiciouslyLowCounts = companiesWithJobs.filter((c) => c.suspiciouslyLow);

// null or homepage careersUrl where jobs exist
for (const company of companies) {
  const cid = company.id;
  const jobCount = (jobsByCompany[cid] || []).length;

  if (jobCount > 0) {
    if (!company.careersUrl) {
      dataQualityIssues.push({
        type: "missing_careers_url",
        companyId: cid,
        companyName: company.name,
        detail: "has jobs but careersUrl is null",
      });
    } else if (
      company.careersUrl === company.website ||
      /^https?:\/\/[^/]+\/?$/.test(company.careersUrl)
    ) {
      dataQualityIssues.push({
        type: "generic_careers_url",
        companyId: cid,
        companyName: company.name,
        detail: `careersUrl looks like a homepage: ${company.careersUrl}`,
      });
    }

    if (!company.ats) {
      dataQualityIssues.push({
        type: "missing_ats",
        companyId: cid,
        companyName: company.name,
        detail: "has jobs but ats is null",
      });
    }

    if (!company.logo && !company.logoDomain) {
      dataQualityIssues.push({
        type: "missing_logo",
        companyId: cid,
        companyName: company.name,
        detail: "has jobs but no logo or logoDomain",
      });
    }

    if (!company.website) {
      dataQualityIssues.push({
        type: "missing_website",
        companyId: cid,
        companyName: company.name,
        detail: "has jobs but website is null",
      });
    }
  }
}

// duplicate job URLs across different companies
const duplicateUrls = [];
for (const [url, cids] of jobUrls) {
  const uniqueCompanies = [...new Set(cids)];
  if (uniqueCompanies.length > 1) {
    duplicateUrls.push({ url, companies: uniqueCompanies });
  }
}
if (duplicateUrls.length > 0) {
  dataQualityIssues.push({
    type: "duplicate_job_urls",
    detail: `${duplicateUrls.length} job URLs appear under multiple companies`,
    examples: duplicateUrls.slice(0, 10),
  });
}

// large companies with suspiciously low job counts
for (const c of suspiciouslyLowCounts) {
  dataQualityIssues.push({
    type: "suspiciously_low_job_count",
    companyId: c.id,
    companyName: c.name,
    detail: `size=${c.size} but only ${c.jobCount} job(s) found — likely undercounting`,
  });
}

// ── Section 4: sector coverage ────────────────────────────────────────────

const sectorMap = {};
for (const company of companies) {
  const sec = company.sector || "Unknown";
  if (!sectorMap[sec]) {
    sectorMap[sec] = { totalCompanies: 0, companiesWithJobs: 0, companiesWithoutJobs: 0, totalJobs: 0 };
  }
  sectorMap[sec].totalCompanies++;
  const jobCount = (jobsByCompany[company.id] || []).length;
  if (jobCount > 0) {
    sectorMap[sec].companiesWithJobs++;
    sectorMap[sec].totalJobs += jobCount;
  } else {
    sectorMap[sec].companiesWithoutJobs++;
  }
}

const sectorCoverage = Object.entries(sectorMap)
  .map(([sector, data]) => ({
    sector,
    ...data,
    coveragePercent: Math.round((data.companiesWithJobs / data.totalCompanies) * 100),
  }))
  .sort((a, b) => b.totalJobs - a.totalJobs);

// ── Section 5: summary ────────────────────────────────────────────────────

const jobsBySector = {};
for (const company of companies) {
  const sec = company.sector || "Unknown";
  const jobCount = (jobsByCompany[company.id] || []).length;
  jobsBySector[sec] = (jobsBySector[sec] || 0) + jobCount;
}

const totalWithJobs = companiesWithJobs.length;
const totalWithoutJobs = companiesWithoutJobs.length;
const totalCompanies = companies.length;
const totalJobs = jobs.length;

const summary = {
  totalCompanies,
  companiesWithJobs: totalWithJobs,
  companiesWithoutJobs: totalWithoutJobs,
  totalJobs,
  coveragePercent: Math.round((totalWithJobs / totalCompanies) * 100),
  jobsBySource: Object.fromEntries(Object.entries(jobsBySource).sort((a, b) => b[1] - a[1])),
  jobsBySector: Object.fromEntries(Object.entries(jobsBySector).sort((a, b) => b[1] - a[1])),
};

// ── Assemble and write output ──────────────────────────────────────────────

const report = {
  generatedAt: new Date().toISOString(),
  summary,
  companiesWithJobs: companiesWithJobs.sort((a, b) => b.jobCount - a.jobCount),
  companiesWithoutJobs: companiesWithoutJobs.sort((a, b) => {
    const order = { easy: 0, medium: 1, hard: 2, unknown: 3 };
    return (order[a.difficulty] ?? 3) - (order[b.difficulty] ?? 3);
  }),
  dataQualityIssues,
  sectorCoverage,
  suspiciouslyLowCounts,
};

const outPath = join(dataDir, "coverage-audit.json");
writeFileSync(outPath, JSON.stringify(report, null, 2));

// ── Console summary ────────────────────────────────────────────────────────

console.log("Coverage Audit");
console.log("==============");
console.log(`Total companies:       ${totalCompanies}`);
console.log(`With jobs:             ${totalWithJobs} (${summary.coveragePercent}%)`);
console.log(`Without jobs:          ${totalWithoutJobs}`);
console.log(`Total jobs:            ${totalJobs.toLocaleString()}`);
console.log("");
console.log("Jobs by source:");
for (const [src, count] of Object.entries(summary.jobsBySource)) {
  console.log(`  ${src.padEnd(24)} ${count.toLocaleString()}`);
}
console.log("");
console.log("Companies without jobs by difficulty:");
const byDiff = {};
for (const c of companiesWithoutJobs) {
  byDiff[c.difficulty] = (byDiff[c.difficulty] || 0) + 1;
}
for (const [d, n] of Object.entries(byDiff)) {
  console.log(`  ${d.padEnd(10)} ${n}`);
}
console.log("");
console.log(`Data quality issues:   ${dataQualityIssues.length}`);
console.log(`Suspiciously low:      ${suspiciouslyLowCounts.length}`);
console.log(`Duplicate job URLs:    ${duplicateUrls.length}`);
console.log("");
console.log(`Report written to: data/coverage-audit.json`);
