import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";

const COMPANIES_PATH = new URL("../data/companies.json", import.meta.url);
const JOBS_PATH = new URL("../data/jobs.json", import.meta.url);
const SCRAPE_REPORT_PATH = new URL("../data/scrape-report.json", import.meta.url);

const FETCHED_AT = new Date().toISOString();
const SOURCE = "workday";
const PAGE_SIZE = 20;
const MAX_JOBS_PER_COMPANY = 2000;
const REQUEST_TIMEOUT_MS = 10000;
const RETRY_DELAY_MS = 3000;
const RATE_LIMIT_DELAY_MS = 10000;
const COMPANY_DELAY_MS = 750;
const WD_ORDER = ["wd103", "wd108", "wd5", "wd3", "wd1"];
const USER_AGENT = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";
const RETRY_FAILED = process.argv.includes("--retry-failed");

const WORKDAY_COMPANIES = {
  "boeing": { tenant: "boeing", site: "EXTERNAL_CAREERS", wd: "wd1" },
  "target": { tenant: "target", site: "targetcareers", wd: "wd5" },
  "home-depot": { tenant: "homedepot", site: "homedepotcareers", wd: "wd3" },
  "deloitte": { tenant: "deloitte", site: "DeloitteUS", wd: "wd1" },
  "accenture": { tenant: "accenture", site: "AccentureCareers", wd: "wd103" },
  "snapchat": { tenant: "snapchat", site: "snap", wd: "wd1" },
  "crowdstrike": { tenant: "crowdstrike", site: "crowdstrikecareers", wd: "wd5" },
  "palo-alto-networks": { tenant: "paloaltonetworks", site: "PaloAltoNetworksJobs", wd: "wd1" },
  "pfizer": { tenant: "pfizer", site: "PfizerCareers", wd: "wd5" },
  "moderna": { tenant: "modernatx", site: "ModernaCareers", wd: "wd5" },
  "at-and-t": { tenant: "att", site: "AttExternal", wd: "wd1" },
  "bank-of-america": { tenant: "bankofamerica", site: "BankofAmericaCareers", wd: "wd3" },
  "d-e-shaw": { tenant: "deshaw", site: "deshaw", wd: "wd5" },
  "deel": { tenant: "letsdeel", site: "Deel", wd: "wd3" },
  "booz-allen-hamilton": { tenant: "bah", site: "BAH_Jobs", wd: "wd1" },
  "bumble": { tenant: "bumble", site: "Bumble", wd: "wd5" },
  "expedia": { tenant: "expedia", site: "search", wd: "wd108" },
  "zendesk": { tenant: "zendesk", site: "zendesk", wd: "wd1" },
  "devoted-health": { tenant: "devoted", site: "DevotedHealth", wd: "wd3" },
  "abbott": { tenant: "abbott", site: "AbbottCareers", wd: "wd1" },
  "medtronic": { tenant: "medtronic", site: "MedtronicCareers", wd: "wd3" },
  "wiz": { tenant: "wizsecurity", site: "WizCareers", wd: "wd3" },
  "walmart": { tenant: "walmart", site: "WalmartExternal", wd: "wd5" },
  "general-motors": { tenant: "generalmotors", site: "Careers_GM", wd: "wd5" },
};

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function cleanText(value) {
  return String(value || "")
    .replace(/\u00a0/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function slugify(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
}

function hashValue(value) {
  return createHash("sha1").update(String(value)).digest("hex").slice(0, 10);
}

function normalizeUrl(value, baseUrl = value) {
  if (!value) return null;

  try {
    const url = new URL(String(value).trim(), baseUrl);
    if (!/^https?:$/i.test(url.protocol)) return null;
    url.hash = "";
    return url.toString();
  } catch {
    return null;
  }
}

function parseTotal(value) {
  const total = Number(value);
  return Number.isFinite(total) && total >= 0 ? total : null;
}

function formatNumber(value) {
  return new Intl.NumberFormat("en-US").format(value);
}

function fallbackNameFromId(id) {
  return id
    .split("-")
    .filter(Boolean)
    .map((word) => word.slice(0, 1).toUpperCase() + word.slice(1))
    .join(" ");
}

function siteFromCompanyName(name) {
  return String(name || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "");
}

function workdayCareersUrl(candidate) {
  return `https://${candidate.tenant}.${candidate.wd}.myworkdayjobs.com/en-US/${candidate.site}`;
}

function workdayApiUrl(candidate) {
  return `https://${candidate.tenant}.${candidate.wd}.myworkdayjobs.com/wday/cxs/${candidate.tenant}/${candidate.site}/jobs`;
}

function workdayHeaders(candidate) {
  return {
    "Content-Type": "application/json",
    "Accept": "application/json",
    "User-Agent": USER_AGENT,
    "Referer": workdayCareersUrl(candidate),
  };
}

function workdayJobUrl(candidate, externalPath) {
  const path = String(externalPath || "").startsWith("/")
    ? String(externalPath)
    : `/${externalPath}`;
  return normalizeUrl(`${workdayCareersUrl(candidate)}${path}`);
}

function candidateKey(candidate) {
  return `${candidate.tenant}|${candidate.site}|${candidate.wd}`.toLowerCase();
}

function candidateLabel(candidate) {
  return `${candidate.tenant}/${candidate.site}/${candidate.wd}`;
}

function buildCandidates(company, primary) {
  const candidates = [];
  const seen = new Set();
  const add = (candidate, source) => {
    const normalized = {
      tenant: cleanText(candidate.tenant),
      site: cleanText(candidate.site),
      wd: cleanText(candidate.wd),
      source,
    };
    if (!normalized.tenant || !normalized.site || !normalized.wd) return;

    const key = candidateKey(normalized);
    if (seen.has(key)) return;
    seen.add(key);
    candidates.push(normalized);
  };

  add(primary, "configured");

  for (const wd of WD_ORDER) {
    add({ tenant: primary.tenant, site: primary.site, wd }, "same_tenant_site");
  }

  const nameSite = siteFromCompanyName(company.name);
  if (nameSite) {
    for (const wd of WD_ORDER) {
      add({ tenant: company.id, site: nameSite, wd }, "company_id_tenant_name_site");
    }
  }

  for (const wd of WD_ORDER) {
    add({ tenant: company.id, site: company.id, wd }, "company_id_tenant_site");
  }

  return candidates;
}

function makeJob(company, candidate, posting) {
  const title = cleanText(posting?.title);
  const url = workdayJobUrl(candidate, posting?.externalPath);
  if (!title || !url) return null;

  const location = cleanText(posting?.locationsText) || null;

  return {
    id: `${company.id}-${slugify(title)}-${hashValue(url)}`,
    companyId: company.id,
    title,
    url,
    location,
    department: null,
    remote: location ? /remote/i.test(location) : false,
    postedAt: null,
    fetchedAt: FETCHED_AT,
    source: SOURCE,
  };
}

function dedupeByUrl(jobs) {
  const byUrl = new Map();

  for (const job of jobs) {
    const key = normalizeUrl(job?.url, job?.url);
    if (!key || byUrl.has(key)) continue;
    byUrl.set(key, job);
  }

  return [...byUrl.values()];
}

function companyIdsWithJobs(jobs) {
  const ids = new Set();

  for (const job of jobs) {
    if (!job?.companyId || !normalizeUrl(job?.url, job?.url)) continue;
    ids.add(job.companyId);
  }

  return ids;
}

async function readJsonIfExists(path, fallback) {
  try {
    return JSON.parse(await readFile(path, "utf8"));
  } catch (error) {
    if (error?.code === "ENOENT") return fallback;
    throw error;
  }
}

async function fetchWorkdayPage(candidate, offset) {
  const endpoint = workdayApiUrl(candidate);
  const body = JSON.stringify({
    limit: PAGE_SIZE,
    offset,
    searchText: "",
  });
  let lastError = null;

  for (let attempt = 0; attempt < 2; attempt += 1) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

    try {
      const response = await fetch(endpoint, {
        method: "POST",
        redirect: "follow",
        signal: controller.signal,
        headers: workdayHeaders(candidate),
        body,
      });
      const retryable = response.status === 429 || response.status >= 500;

      if (retryable && attempt === 0) {
        clearTimeout(timeout);
        lastError = {
          ok: false,
          status: response.status,
          endpoint,
          finalUrl: response.url,
          attempts: attempt + 1,
          jobPostings: [],
          total: null,
          error: `HTTP ${response.status}`,
        };

        try {
          await response.body?.cancel?.();
        } catch {
          // Ignore body cancellation failures before retrying.
        }

        await sleep(response.status === 429 ? RATE_LIMIT_DELAY_MS : RETRY_DELAY_MS);
        continue;
      }

      const text = await response.text();
      clearTimeout(timeout);

      if (!response.ok) {
        return {
          ok: false,
          status: response.status,
          endpoint,
          finalUrl: response.url,
          attempts: attempt + 1,
          jobPostings: [],
          total: null,
          error: `HTTP ${response.status}`,
        };
      }

      let json = null;
      try {
        json = JSON.parse(text);
      } catch {
        return {
          ok: false,
          status: response.status,
          endpoint,
          finalUrl: response.url,
          attempts: attempt + 1,
          jobPostings: [],
          total: null,
          error: "invalid JSON response",
        };
      }

      return {
        ok: true,
        status: response.status,
        endpoint,
        finalUrl: response.url,
        attempts: attempt + 1,
        jobPostings: Array.isArray(json?.jobPostings) ? json.jobPostings : [],
        total: parseTotal(json?.total),
        error: null,
      };
    } catch (error) {
      clearTimeout(timeout);
      return {
        ok: false,
        status: null,
        endpoint,
        finalUrl: endpoint,
        attempts: attempt + 1,
        jobPostings: [],
        total: null,
        error: error?.name === "AbortError" ? "timeout" : error?.message || "fetch failed",
      };
    }
  }

  return {
    ...lastError,
    attempts: 2,
  };
}

function pageReport(candidate, offset, response) {
  return {
    tenant: candidate.tenant,
    site: candidate.site,
    wd: candidate.wd,
    offset,
    endpoint: response.endpoint,
    httpStatus: response.status,
    attempts: response.attempts,
    total: response.total,
    jobPostingCount: response.jobPostings.length,
    error: response.error,
  };
}

async function scrapeCandidate(company, candidate) {
  const jobs = [];
  const pageReports = [];
  let total = null;

  for (let offset = 0; offset < MAX_JOBS_PER_COMPANY; offset += PAGE_SIZE) {
    const response = await fetchWorkdayPage(candidate, offset);
    pageReports.push(pageReport(candidate, offset, response));

    if (!response.ok) {
      return {
        candidate,
        careersUrl: workdayCareersUrl(candidate),
        atsSlug: `${candidate.tenant}/${candidate.site}`,
        succeeded: false,
        jobCount: 0,
        pagesFetched: pageReports.length,
        pagesScraped: pageReports.filter((report) => report.jobPostingCount > 0).length,
        totalAvailable: total,
        capped: false,
        error: response.error || `HTTP ${response.status}`,
        jobs: [],
        pageReports,
      };
    }

    if (response.total !== null && response.total > 0) {
      total = response.total;
    }

    if (response.jobPostings.length === 0) break;

    for (const posting of response.jobPostings) {
      const job = makeJob(company, candidate, posting);
      if (job) jobs.push(job);
    }

    if (total !== null && offset + PAGE_SIZE >= total) break;
  }

  const dedupedJobs = dedupeByUrl(jobs).slice(0, MAX_JOBS_PER_COMPANY);
  const sawPostings = pageReports.some((report) => report.jobPostingCount > 0);
  const succeeded = dedupedJobs.length > 0;
  const error = succeeded
    ? null
    : sawPostings
      ? "job postings did not include valid title and externalPath values"
      : "no job postings returned";

  return {
    candidate,
    careersUrl: workdayCareersUrl(candidate),
    atsSlug: `${candidate.tenant}/${candidate.site}`,
    succeeded,
    jobCount: dedupedJobs.length,
    pagesFetched: pageReports.length,
    pagesScraped: pageReports.filter((report) => report.jobPostingCount > 0).length,
    totalAvailable: total,
    capped: total !== null && total > MAX_JOBS_PER_COMPANY,
    error,
    jobs: succeeded ? dedupedJobs : [],
    pageReports,
  };
}

function attemptSummary(result) {
  const firstPage = result.pageReports[0] || null;

  return {
    tenant: result.candidate.tenant,
    site: result.candidate.site,
    wd: result.candidate.wd,
    source: result.candidate.source,
    endpoint: workdayApiUrl(result.candidate),
    careersUrl: workdayCareersUrl(result.candidate),
    succeeded: result.succeeded,
    jobCount: result.jobCount,
    pagesFetched: result.pagesFetched,
    firstPageStatus: firstPage?.httpStatus ?? null,
    firstPageJobPostings: firstPage?.jobPostingCount ?? 0,
    error: result.error,
  };
}

function failedReason(attempts) {
  const details = attempts
    .slice(0, 5)
    .map((attempt) => `${attempt.tenant}/${attempt.site}/${attempt.wd}: ${attempt.error || "0 jobs"}`);

  const suffix = attempts.length > 5 ? `; ${attempts.length - 5} more variants tried` : "";
  return details.length > 0
    ? `all tenant variants failed (${details.join("; ")}${suffix})`
    : "all tenant variants failed";
}

async function scrapeCompany(company, primary) {
  const attempts = [];

  for (const candidate of buildCandidates(company, primary)) {
    const result = await scrapeCandidate(company, candidate);
    attempts.push(attemptSummary(result));

    if (!result.succeeded) continue;

    console.log(`✓ ${company.name} — workday — ${formatNumber(result.jobCount)} jobs — ${result.pagesFetched} pages`);

    return {
      id: company.id,
      name: company.name,
      source: SOURCE,
      succeeded: true,
      jobCount: result.jobCount,
      pagesFetched: result.pagesFetched,
      pagesScraped: result.pagesScraped,
      totalAvailable: result.totalAvailable,
      capped: result.capped,
      careersUrl: result.careersUrl,
      atsSlug: result.atsSlug,
      tenant: result.candidate.tenant,
      site: result.candidate.site,
      wd: result.candidate.wd,
      variantSource: result.candidate.source,
      errors: [],
      attempts,
      pageReports: result.pageReports,
      jobs: result.jobs,
    };
  }

  const reason = failedReason(attempts);
  console.log(`✗ ${company.name} — all tenant variants failed`);

  return {
    id: company.id,
    name: company.name,
    source: SOURCE,
    succeeded: false,
    jobCount: 0,
    pagesFetched: attempts.reduce((sum, attempt) => sum + attempt.pagesFetched, 0),
    pagesScraped: 0,
    totalAvailable: null,
    capped: false,
    careersUrl: null,
    atsSlug: null,
    tenant: null,
    site: null,
    wd: null,
    variantSource: null,
    errors: [reason],
    attempts,
    pageReports: [],
    jobs: [],
  };
}

function mergeJobs(existingJobs, scrapedJobs, targetCompanyIds) {
  const originalUrls = new Set();
  const byUrl = new Map();
  const added = [];

  for (const job of existingJobs) {
    const key = normalizeUrl(job?.url, job?.url);
    if (!key) continue;

    originalUrls.add(key);
    if (job?.source === SOURCE && targetCompanyIds.has(job.companyId)) continue;
    byUrl.set(key, job);
  }

  for (const job of scrapedJobs) {
    const key = normalizeUrl(job?.url, job?.url);
    if (!key) continue;

    byUrl.set(key, job);
    if (!originalUrls.has(key)) added.push(job);
  }

  return {
    merged: [...byUrl.values()].sort((a, b) => {
      const companyCompare = String(a.companyId).localeCompare(String(b.companyId));
      return companyCompare || String(a.title).localeCompare(String(b.title));
    }),
    added,
  };
}

function updateCompanies(companies, successfulResults) {
  const byId = new Map(successfulResults.map((result) => [result.id, result]));

  return companies.map((company) => {
    const result = byId.get(company.id);
    if (!result) return company;

    return {
      ...company,
      careersUrl: result.careersUrl,
      ats: SOURCE,
      atsSlug: result.atsSlug,
    };
  });
}

async function appendScrapeReport(report) {
  const existing = await readJsonIfExists(SCRAPE_REPORT_PATH, null);
  const reports = Array.isArray(existing)
    ? [...existing, report]
    : existing
      ? [existing, report]
      : [report];

  await writeFile(SCRAPE_REPORT_PATH, `${JSON.stringify(reports, null, 2)}\n`);
}

function summarizeRun(results, addedJobs, allJobs) {
  const successful = results.filter((result) => result.succeeded);
  const failed = results.filter((result) => !result.succeeded);

  return {
    targetCompanies: results.length,
    companiesSucceeded: successful.length,
    companiesFailed: failed.length,
    totalJobsScraped: results.reduce((sum, result) => sum + result.jobCount, 0),
    totalNewJobsAdded: addedJobs.length,
    totalJobsInFile: allJobs.length,
  };
}

function reportCompany(result) {
  const { jobs, ...metadata } = result;

  return {
    ...metadata,
    sampleJobs: jobs.slice(0, 5).map((job) => ({
      title: job.title,
      url: job.url,
      location: job.location,
      department: job.department,
    })),
  };
}

async function main() {
  const companies = JSON.parse(await readFile(COMPANIES_PATH, "utf8"));
  const existingJobs = await readJsonIfExists(JOBS_PATH, []);
  const existingJobList = Array.isArray(existingJobs) ? existingJobs : [];
  const companyIdsWithExistingJobs = companyIdsWithJobs(existingJobList);
  const companiesById = new Map(companies.map((company) => [company.id, company]));
  const targets = Object.entries(WORKDAY_COMPANIES).map(([id, primary]) => {
    const company = companiesById.get(id);

    return {
      company: {
        ...(company || {}),
        id,
        name: company?.name || fallbackNameFromId(id),
      },
      primary,
    };
  }).filter(({ company }) => !RETRY_FAILED || !companyIdsWithExistingJobs.has(company.id));
  const results = [];

  if (RETRY_FAILED) {
    console.log(`Retry failed mode: processing ${targets.length} companies with no existing jobs.`);
  }

  for (let index = 0; index < targets.length; index += 1) {
    const { company, primary } = targets[index];
    results.push(await scrapeCompany(company, primary));

    if (index < targets.length - 1) {
      await sleep(COMPANY_DELAY_MS);
    }
  }

  const successful = results.filter((result) => result.succeeded);
  const failed = results.filter((result) => !result.succeeded);
  const scrapedJobs = dedupeByUrl(successful.flatMap((result) => result.jobs));
  const targetCompanyIds = new Set(targets.map(({ company }) => company.id));
  const { merged: allJobs, added: addedJobs } = mergeJobs(existingJobList, scrapedJobs, targetCompanyIds);

  const addedByCompany = new Map();
  for (const job of addedJobs) {
    addedByCompany.set(job.companyId, (addedByCompany.get(job.companyId) || 0) + 1);
  }

  for (const result of results) {
    result.newJobCount = addedByCompany.get(result.id) || 0;
  }

  const updatedCompanies = updateCompanies(companies, successful);
  const runReport = {
    generatedAt: FETCHED_AT,
    source: SOURCE,
    mode: RETRY_FAILED ? "retry_failed" : "full",
    summary: summarizeRun(results, addedJobs, allJobs),
    companies: results.map(reportCompany),
  };

  await writeFile(JOBS_PATH, `${JSON.stringify(allJobs, null, 2)}\n`);
  await writeFile(COMPANIES_PATH, `${JSON.stringify(updatedCompanies, null, 2)}\n`);
  await appendScrapeReport(runReport);

  console.log("");
  console.log("Summary");
  console.log(`Companies succeeded: ${successful.length}`);
  console.log(`Companies failed: ${failed.length}`);
  console.log(`Total new jobs added: ${addedJobs.length}`);

  if (failed.length > 0) {
    console.log("Failed companies:");
    for (const result of failed) {
      console.log(`- ${result.name}: ${result.errors.join("; ") || "failed"}`);
    }
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
