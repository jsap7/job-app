import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";

const COMPANIES_PATH = new URL("../data/companies.json", import.meta.url);
const CAREERS_REPORT_PATH = new URL("../data/careers-report.json", import.meta.url);
const JOBS_PATH = new URL("../data/jobs.json", import.meta.url);
const SCRAPE_REPORT_PATH = new URL("../data/scrape-report.json", import.meta.url);

const FETCHED_AT = new Date().toISOString();
const LIMIT = 100;
const REQUEST_TIMEOUT_MS = 12000;
const RETRY_DELAY_MS = 2500;
const MAX_PAGES = 100;
const USER_AGENT = "meerko-smartrecruiters-scraper/1.0";
const RESERVED_SLUGS = new Set(["api", "career-site-ui", "static"]);

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function slugify(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
}

function hashUrl(value) {
  return createHash("sha1").update(value).digest("hex").slice(0, 10);
}

function cleanText(value) {
  return String(value || "")
    .replace(/\u00a0/g, " ")
    .replace(/\s+/g, " ")
    .replace(/\s+([,;:])/g, "$1")
    .trim();
}

function normalizeUrl(value, baseUrl) {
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

function normalizeSlugCandidate(value) {
  const slug = cleanText(value)
    .replace(/^\/+|\/+$/g, "")
    .split(/[/?#]/)[0]
    .trim();

  if (!slug) return null;
  if (slug.length > 100) return null;
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(slug)) return null;
  if (RESERVED_SLUGS.has(slug.toLowerCase())) return null;
  return slug;
}

function pathSegments(url) {
  return url.pathname
    .split("/")
    .map((segment) => {
      try {
        return decodeURIComponent(segment);
      } catch {
        return segment;
      }
    })
    .filter(Boolean);
}

function smartRecruitersSlugFromUrl(value) {
  const url = normalizeUrl(value, "https://careers.smartrecruiters.com/");
  if (!url) return null;

  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();
    if (host !== "careers.smartrecruiters.com" && host !== "jobs.smartrecruiters.com") return null;

    const [first] = pathSegments(parsed);
    return normalizeSlugCandidate(first);
  } catch {
    return null;
  }
}

function smartRecruitersUrlScore(value) {
  const url = normalizeUrl(value, "https://careers.smartrecruiters.com/");
  if (!url) return 0;

  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();
    const segments = pathSegments(parsed);

    if (host === "careers.smartrecruiters.com" && segments.length === 1) return 100;
    if (host === "careers.smartrecruiters.com") return 80;
    if (host === "jobs.smartrecruiters.com" && segments.length >= 1) return 60;
    return 0;
  } catch {
    return 0;
  }
}

function unique(values) {
  const seen = new Set();
  const results = [];

  for (const value of values) {
    if (!value || seen.has(value)) continue;
    seen.add(value);
    results.push(value);
  }

  return results;
}

function slugCandidates(company) {
  const sources = [
    ...(Array.isArray(company.atsLinks) ? company.atsLinks.map((link) => link?.url) : []),
    company.careersUrl,
    company.jobLinkPattern,
  ].filter(Boolean);

  const extracted = sources
    .map((url) => ({
      slug: smartRecruitersSlugFromUrl(url),
      score: smartRecruitersUrlScore(url),
    }))
    .filter((candidate) => candidate.slug && candidate.score > 0)
    .sort((a, b) => b.score - a.score)
    .map((candidate) => candidate.slug);

  const fallback = [
    company.atsSlug,
    company.name && String(company.name).replace(/[^A-Za-z0-9_-]+/g, ""),
    company.id,
    slugify(company.name),
  ].map(normalizeSlugCandidate);

  return unique([...extracted, ...fallback]);
}

function locationText(location) {
  if (!location || typeof location !== "object") return null;

  const fullLocation = cleanText(location.fullLocation);
  if (fullLocation) return fullLocation;

  const city = cleanText(location.city);
  const region = cleanText(location.region);
  const country = cleanText(location.country);
  const remote = location.remote === true ? "Remote" : null;
  return [city, region, country, remote].filter(Boolean).join(", ") || null;
}

function jobUrl(posting, slug, title) {
  const fromRef = normalizeUrl(posting?.ref, "https://jobs.smartrecruiters.com/");
  if (fromRef) {
    try {
      const parsed = new URL(fromRef);
      if (parsed.hostname.toLowerCase() !== "api.smartrecruiters.com") return fromRef;
    } catch {
      return fromRef;
    }
  }

  if (!posting?.id) return null;
  const titleSlug = slugify(title);
  const path = titleSlug ? `${posting.id}-${titleSlug}` : String(posting.id);
  return normalizeUrl(`https://jobs.smartrecruiters.com/${encodeURIComponent(slug)}/${encodeURIComponent(path)}`, "https://jobs.smartrecruiters.com/");
}

function makeJob(company, slug, posting) {
  const title = cleanText(posting?.name);
  const url = jobUrl(posting, slug, title);
  if (!title || !url) return null;

  const location = locationText(posting.location);
  const department = cleanText(posting.department?.label) || null;
  const remoteText = `${title} ${location || ""} ${department || ""}`;

  return {
    id: `${company.id}-${slugify(title)}-${hashUrl(url)}`,
    companyId: company.id,
    title,
    url,
    location,
    department,
    remote: posting.location?.remote === true || /\bremote\b/i.test(remoteText),
    postedAt: posting.releasedDate || null,
    fetchedAt: FETCHED_AT,
    source: "smartrecruiters",
  };
}

function dedupeByUrl(jobs) {
  const seen = new Map();

  for (const job of jobs) {
    const key = normalizeUrl(job.url, job.url);
    if (!key || seen.has(key)) continue;
    seen.set(key, job);
  }

  return [...seen.values()];
}

async function readJsonIfExists(path, fallback) {
  try {
    return JSON.parse(await readFile(path, "utf8"));
  } catch (error) {
    if (error?.code === "ENOENT") return fallback;
    throw error;
  }
}

async function fetchJson(url) {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

    try {
      const response = await fetch(url, {
        redirect: "follow",
        signal: controller.signal,
        headers: {
          "Accept": "application/json",
          "User-Agent": USER_AGENT,
        },
      });

      const retryable = response.status === 429 || response.status >= 500;
      if (retryable && attempt === 0) {
        clearTimeout(timeout);
        await response.body?.cancel?.();
        await sleep(RETRY_DELAY_MS);
        continue;
      }

      const text = await response.text();
      clearTimeout(timeout);

      try {
        return {
          ok: response.ok,
          status: response.status,
          finalUrl: response.url,
          json: JSON.parse(text),
          attempts: attempt + 1,
        };
      } catch {
        return {
          ok: response.ok,
          status: response.status,
          finalUrl: response.url,
          json: null,
          attempts: attempt + 1,
          error: "invalid json",
        };
      }
    } catch (error) {
      clearTimeout(timeout);
      return {
        ok: false,
        status: null,
        finalUrl: url,
        json: null,
        attempts: attempt + 1,
        error: error?.name === "AbortError" ? "timeout" : error?.message || "fetch failed",
      };
    }
  }

  return {
    ok: false,
    status: null,
    finalUrl: url,
    json: null,
    attempts: 2,
    error: "fetch failed",
  };
}

async function fetchPostingsPage(slug, offset) {
  const url = new URL(`https://api.smartrecruiters.com/v1/companies/${encodeURIComponent(slug)}/postings`);
  url.searchParams.set("offset", String(offset));
  url.searchParams.set("limit", String(LIMIT));
  return fetchJson(url.toString());
}

async function scrapeSlug(company, slug) {
  const jobsByUrl = new Map();
  const pageReports = [];
  const errors = [];
  let pagesFetched = 0;
  let pagesScraped = 0;

  for (let pageIndex = 0; pageIndex < MAX_PAGES; pageIndex += 1) {
    const offset = pageIndex * LIMIT;
    const response = await fetchPostingsPage(slug, offset);
    pagesFetched += 1;

    if (!response.ok) {
      errors.push(`${response.finalUrl}: ${response.error || `HTTP ${response.status}`}`);
      break;
    }

    const postings = Array.isArray(response.json?.content) ? response.json.content : null;
    if (!postings) {
      errors.push(`${response.finalUrl}: unexpected response shape`);
      break;
    }

    const pageJobs = postings
      .map((posting) => makeJob(company, slug, posting))
      .filter(Boolean);

    let newJobCount = 0;
    for (const job of pageJobs) {
      const key = normalizeUrl(job.url, job.url);
      if (!key || jobsByUrl.has(key)) continue;
      jobsByUrl.set(key, job);
      newJobCount += 1;
    }

    pageReports.push({
      pageUrl: response.finalUrl,
      offset,
      limit: LIMIT,
      jobCount: pageJobs.length,
      newJobCount,
      selectorsUsed: ["SmartRecruiters postings API"],
      selectorDiagnostics: [],
    });

    if (newJobCount > 0) pagesScraped += 1;
    if (postings.length === 0) break;
  }

  if (pageReports.length >= MAX_PAGES) errors.push(`stopped after ${MAX_PAGES} pages`);

  return {
    slug,
    jobs: [...jobsByUrl.values()],
    pagesFetched,
    pagesScraped,
    pageReports,
    errors,
    slugResolved: pageReports.length > 0 && !errors.some((error) => /HTTP 404|unexpected response shape/.test(error)),
  };
}

async function scrapeCompany(company) {
  const candidates = slugCandidates(company);
  const slugReports = [];

  if (candidates.length === 0) {
    return {
      id: company.id,
      name: company.name,
      careersUrl: company.careersUrl,
      atsSlug: null,
      succeeded: false,
      jobCount: 0,
      pagesScraped: 0,
      pagesFetched: 0,
      selectorsUsed: [],
      errors: ["no SmartRecruiters slug candidates found"],
      jobs: [],
      pageReports: [],
      slugCandidates: [],
    };
  }

  for (const slug of candidates) {
    const result = await scrapeSlug(company, slug);
    slugReports.push({
      slug,
      pagesFetched: result.pagesFetched,
      jobCount: result.jobs.length,
      errors: result.errors,
    });

    if (result.slugResolved) {
      const succeeded = result.jobs.length > 0;
      const errors = succeeded ? result.errors : [...result.errors, "no SmartRecruiters API jobs found"];

      console.log(`${succeeded ? "✓" : "✗"} ${company.name} — ${result.jobs.length} jobs — slug ${slug}`);

      return {
        id: company.id,
        name: company.name,
        careersUrl: company.careersUrl,
        atsSlug: slug,
        succeeded,
        jobCount: result.jobs.length,
        pagesScraped: result.pagesScraped,
        pagesFetched: result.pagesFetched,
        selectorsUsed: ["https://api.smartrecruiters.com/v1/companies/{slug}/postings"],
        errors,
        jobs: result.jobs,
        pageReports: result.pageReports,
        slugCandidates: candidates,
        slugReports,
      };
    }
  }

  const errors = slugReports.flatMap((report) => report.errors.map((error) => `${report.slug}: ${error}`));

  console.log(`✗ ${company.name} — 0 jobs — no working slug`);

  return {
    id: company.id,
    name: company.name,
    careersUrl: company.careersUrl,
    atsSlug: null,
    succeeded: false,
    jobCount: 0,
    pagesScraped: 0,
    pagesFetched: slugReports.reduce((sum, report) => sum + report.pagesFetched, 0),
    selectorsUsed: [],
    errors: errors.length > 0 ? errors : ["no working SmartRecruiters slug found"],
    jobs: [],
    pageReports: [],
    slugCandidates: candidates,
    slugReports,
  };
}

function mergeJobs(existingJobs, scrapedJobs, targetCompanyIds) {
  const byUrl = new Map();

  for (const job of existingJobs) {
    if (job?.source === "smartrecruiters" && targetCompanyIds.has(job.companyId)) continue;
    const key = normalizeUrl(job.url, job.url);
    if (key) byUrl.set(key, job);
  }

  for (const job of scrapedJobs) {
    const key = normalizeUrl(job.url, job.url);
    if (key) byUrl.set(key, job);
  }

  return [...byUrl.values()].sort((a, b) => {
    const companyCompare = String(a.companyId).localeCompare(String(b.companyId));
    return companyCompare || String(a.title).localeCompare(String(b.title));
  });
}

function updateCompanies(companies, successfulResults) {
  const byId = new Map(successfulResults.map((result) => [result.id, result]));

  return companies.map((company) => {
    const result = byId.get(company.id);
    if (!result) return company;

    return {
      ...company,
      careersUrl: result.careersUrl,
      ats: "smartrecruiters",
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

async function main() {
  const careersReport = JSON.parse(await readFile(CAREERS_REPORT_PATH, "utf8"));
  const reportCompanies = Array.isArray(careersReport.companies) ? careersReport.companies : [];
  const companies = reportCompanies.filter((company) => company.structureType === "smartrecruiters");
  const results = [];

  for (const company of companies) {
    results.push(await scrapeCompany(company));
  }

  const successful = results.filter((result) => result.succeeded);
  const failed = results.filter((result) => !result.succeeded);
  const scrapedJobs = dedupeByUrl(results.flatMap((result) => result.jobs));
  const targetCompanyIds = new Set(companies.map((company) => company.id));
  const existingJobs = await readJsonIfExists(JOBS_PATH, []);
  const allJobs = mergeJobs(Array.isArray(existingJobs) ? existingJobs : [], scrapedJobs, targetCompanyIds);
  const currentCompanies = JSON.parse(await readFile(COMPANIES_PATH, "utf8"));
  const updatedCompanies = updateCompanies(currentCompanies, successful);
  const scrapeReport = {
    generatedAt: FETCHED_AT,
    source: "smartrecruiters",
    summary: {
      targetCompanies: companies.length,
      companiesSucceeded: successful.length,
      companiesFailed: failed.length,
      totalJobsScraped: scrapedJobs.length,
      totalJobsInFile: allJobs.length,
    },
    companies: results.map(({ jobs, ...result }) => ({
      ...result,
      sampleJobs: jobs.slice(0, 5).map((job) => ({
        title: job.title,
        url: job.url,
        location: job.location,
        department: job.department,
      })),
    })),
  };

  await writeFile(JOBS_PATH, `${JSON.stringify(allJobs, null, 2)}\n`);
  await writeFile(COMPANIES_PATH, `${JSON.stringify(updatedCompanies, null, 2)}\n`);
  await appendScrapeReport(scrapeReport);

  console.log("");
  console.log("Summary");
  console.log(`Total jobs scraped: ${scrapeReport.summary.totalJobsScraped}`);
  console.log(`Companies succeeded: ${successful.length}`);
  console.log(`Companies failed: ${failed.length}`);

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
