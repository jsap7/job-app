import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";

const COMPANIES_PATH = new URL("../data/companies.json", import.meta.url);
const CAREERS_REPORT_PATH = new URL("../data/careers-report.json", import.meta.url);
const JOBS_PATH = new URL("../data/jobs.json", import.meta.url);
const SCRAPE_REPORT_PATH = new URL("../data/scrape-report.json", import.meta.url);

const FETCHED_AT = new Date().toISOString();
const REQUEST_TIMEOUT_MS = 8000;
const RETRY_DELAY_MS = 2000;
const COMPANY_DELAY_MS = 500;
const USER_AGENT = "meerko-ats-api-scraper/1.0";

const TARGET_STRUCTURE_TYPES = new Set([
  "greenhouse_embed",
  "ashby_embed",
  "lever_embed",
  "redirect_to_ats",
]);

const SUPPORTED_ATS = new Set(["greenhouse", "ashby", "lever"]);

const ATS_SLUG_OVERRIDES = {
  "anduril": { greenhouse: "andurilindustries" },
  "glean": { greenhouse: "gleanwork" },
};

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
    .replace(/&quot;/gi, '"')
    .replace(/&amp;/gi, "&")
    .replace(/&#x2F;/gi, "/")
    .replace(/&#47;/g, "/")
    .replace(/\\u002F/gi, "/")
    .replace(/\\\//g, "/")
    .replace(/\u00a0/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeUrl(value, baseUrl = value) {
  if (!value) return null;

  try {
    const url = new URL(cleanText(value), baseUrl);
    if (!/^https?:$/i.test(url.protocol)) return null;
    url.hash = "";
    return url.toString();
  } catch {
    return null;
  }
}

function toUrl(value, baseUrl = null) {
  const normalized = normalizeUrl(value, baseUrl || value);
  if (!normalized) return null;

  try {
    return new URL(normalized);
  } catch {
    return null;
  }
}

function unique(values) {
  const seen = new Set();
  const results = [];

  for (const value of values) {
    const cleaned = cleanText(value);
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    results.push(cleaned);
  }

  return results;
}

async function readJsonIfExists(path, fallback) {
  try {
    return JSON.parse(await readFile(path, "utf8"));
  } catch (error) {
    if (error?.code === "ENOENT") return fallback;
    throw error;
  }
}

async function fetchText(url, { accept = "application/json" } = {}) {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

    try {
      const response = await fetch(url, {
        redirect: "follow",
        signal: controller.signal,
        headers: {
          "Accept": accept,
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

      return {
        ok: response.ok,
        status: response.status,
        finalUrl: response.url,
        text,
        attempts: attempt + 1,
      };
    } catch (error) {
      clearTimeout(timeout);
      return {
        ok: false,
        status: null,
        finalUrl: url,
        text: "",
        attempts: attempt + 1,
        error: error?.name === "AbortError" ? "timeout" : error?.message || "fetch failed",
      };
    }
  }

  return {
    ok: false,
    status: null,
    finalUrl: url,
    text: "",
    attempts: 2,
    error: "fetch failed",
  };
}

async function fetchJson(url) {
  const result = await fetchText(url, { accept: "application/json" });
  if (!result.ok) return { ...result, json: null };

  try {
    return { ...result, json: JSON.parse(result.text) };
  } catch {
    return { ...result, json: null, error: "invalid json" };
  }
}

async function resolveFinalUrl(url) {
  const result = await fetchText(url, { accept: "text/html,application/xhtml+xml" });
  return {
    ok: result.ok,
    status: result.status,
    finalUrl: result.finalUrl,
    attempts: result.attempts,
    error: result.error || null,
  };
}

function detectAtsFromUrl(value) {
  const url = toUrl(value);
  if (!url) return { ats: null, slug: null };

  const host = url.hostname.toLowerCase();
  if (/(^|\.)greenhouse\.io$/.test(host)) {
    return { ats: "greenhouse", slug: extractGreenhouseSlug(value) };
  }

  if (host === "jobs.ashbyhq.com") {
    return { ats: "ashby", slug: extractAshbySlug(value) };
  }

  if (host === "jobs.lever.co" || host === "api.lever.co") {
    return { ats: "lever", slug: extractLeverSlug(value) };
  }

  if (/(^|\.)myworkdayjobs\.com$|(^|\.)workdayjobs\.com$/.test(host)) {
    return { ats: "workday", slug: null };
  }

  return { ats: null, slug: null };
}

function pathSegments(value) {
  const url = toUrl(value);
  if (!url) return [];

  return url.pathname
    .split("/")
    .map((segment) => {
      try {
        return decodeURIComponent(segment);
      } catch {
        return segment;
      }
    })
    .map(cleanText)
    .filter(Boolean);
}

function validSlug(value) {
  const slug = cleanText(value).replace(/^\/+|\/+$/g, "");
  if (!slug) return null;
  if (/[{}$]/.test(slug)) return null;
  if (/^(api|embed|jobs?|departments?|offices?|images?|assets?)$/i.test(slug)) return null;
  if (/^[a-f0-9-]{24,}$/i.test(slug)) return null;
  return slug;
}

function extractGreenhouseSlug(value) {
  const url = toUrl(value);
  if (!url) return null;

  const host = url.hostname.toLowerCase();
  if (!/(^|\.)greenhouse\.io$/.test(host)) return null;

  const forParam = validSlug(url.searchParams.get("for"));
  if (forParam) return forParam;

  const segments = pathSegments(value);
  const boardsIndex = segments.findIndex((segment) => segment.toLowerCase() === "boards");
  if (boardsIndex >= 0) return validSlug(segments[boardsIndex + 1]);

  const first = validSlug(segments[0]);
  if (first) return first;

  return null;
}

function extractAshbySlug(value) {
  const url = toUrl(value);
  if (!url || url.hostname.toLowerCase() !== "jobs.ashbyhq.com") return null;
  return validSlug(pathSegments(value)[0]);
}

function extractLeverSlug(value) {
  const url = toUrl(value);
  if (!url) return null;

  const host = url.hostname.toLowerCase();
  const segments = pathSegments(value);
  if (host === "jobs.lever.co") return validSlug(segments[0]);

  if (host === "api.lever.co") {
    const postingsIndex = segments.findIndex((segment) => segment.toLowerCase() === "postings");
    if (postingsIndex >= 0) return validSlug(segments[postingsIndex + 1]);
  }

  return null;
}

function structureAts(structureType) {
  if (structureType === "greenhouse_embed") return "greenhouse";
  if (structureType === "ashby_embed") return "ashby";
  if (structureType === "lever_embed") return "lever";
  return null;
}

function slugsFromAtsLinks(reportCompany, ats) {
  const links = Array.isArray(reportCompany.atsLinks) ? reportCompany.atsLinks : [];
  const extractors = {
    greenhouse: extractGreenhouseSlug,
    ashby: extractAshbySlug,
    lever: extractLeverSlug,
  };

  return unique(
    links
      .filter((link) => link?.type === ats || detectAtsFromUrl(link?.url).ats === ats)
      .map((link) => extractors[ats](link.url)),
  );
}

async function atsPlans(reportCompany, company) {
  const plans = [];
  const push = (ats, slug = null, source = "inferred", careersUrl = reportCompany.careersUrl) => {
    if (!ats || plans.some((plan) => plan.ats === ats)) return;
    plans.push({ ats, slug, source, careersUrl });
  };

  if (reportCompany.structureType === "redirect_to_ats" && reportCompany.careersUrl) {
    const redirect = await resolveFinalUrl(reportCompany.careersUrl);
    const detected = detectAtsFromUrl(redirect.finalUrl);
    push(detected.ats, detected.slug, "redirect", redirect.finalUrl || reportCompany.careersUrl);

    if (detected.ats && !SUPPORTED_ATS.has(detected.ats)) {
      plans.push({
        ats: detected.ats,
        slug: detected.slug,
        source: "redirect",
        careersUrl: redirect.finalUrl || reportCompany.careersUrl,
        unsupported: true,
      });
    }
  }

  if (SUPPORTED_ATS.has(company?.ats)) push(company.ats, company.atsSlug, "companies.json");
  push(structureAts(reportCompany.structureType), null, "structureType");

  for (const link of reportCompany.atsLinks || []) {
    const ats = SUPPORTED_ATS.has(link?.type) ? link.type : detectAtsFromUrl(link?.url).ats;
    if (SUPPORTED_ATS.has(ats)) push(ats, null, "atsLinks");
  }

  return plans.filter((plan, index, all) => {
    if (!plan.unsupported) return true;
    return !all.some((other, otherIndex) => otherIndex !== index && other.ats === plan.ats);
  });
}

function slugCandidates(reportCompany, company, plan) {
  const fromCompany = company?.ats === plan.ats ? company.atsSlug : null;
  return unique([
    plan.slug,
    fromCompany,
    ATS_SLUG_OVERRIDES[company.id]?.[plan.ats],
    ...slugsFromAtsLinks(reportCompany, plan.ats),
    company.id,
    slugify(company.name),
  ]);
}

function endpointFor(ats, slug) {
  const encoded = encodeURIComponent(slug);

  if (ats === "greenhouse") {
    return `https://boards-api.greenhouse.io/v1/boards/${encoded}/jobs?content=true`;
  }

  if (ats === "ashby") {
    return `https://jobs.ashbyhq.com/api/non-user-facing/posting-group/job-postings?organizationHostedJobsPageName=${encoded}`;
  }

  if (ats === "lever") {
    return `https://api.lever.co/v0/postings/${encoded}?mode=json`;
  }

  return null;
}

function timestampToIso(value) {
  if (!value) return null;

  if (typeof value === "number") {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date.toISOString();
  }

  const date = new Date(String(value));
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function makeJob(company, source, fields) {
  const title = cleanText(fields.title);
  const url = normalizeUrl(fields.url);
  if (!title || !url) return null;

  const location = cleanText(fields.location) || null;
  const department = cleanText(fields.department) || null;

  return {
    id: `${company.id}-${slugify(title)}-${hashUrl(url)}`,
    companyId: company.id,
    title,
    url,
    location,
    department,
    remote: location ? /remote/i.test(location) : false,
    postedAt: timestampToIso(fields.postedAt),
    fetchedAt: FETCHED_AT,
    source,
  };
}

function greenhouseJobs(company, json) {
  if (!Array.isArray(json?.jobs)) return null;

  return json.jobs
    .map((job) => makeJob(company, "greenhouse", {
      title: job.title,
      url: job.absolute_url,
      location: job.location?.name,
      department: job.departments?.[0]?.name,
      postedAt: job.updated_at,
    }))
    .filter(Boolean);
}

function ashbyJobs(company, json, slug) {
  const postings = Array.isArray(json?.jobPostings)
    ? json.jobPostings
    : json?.jobBoard?.jobPostings;

  if (!Array.isArray(postings)) return null;

  return postings
    .filter((job) => job.jobPostingState === "Listed" || job.isListed === true)
    .map((job) => makeJob(company, "ashby", {
      title: job.title,
      url: job.externalLink || `https://jobs.ashbyhq.com/${encodeURIComponent(slug)}/${job.id}`,
      location: formatAshbyLocation(job),
      department: job.departmentName || job.teamName,
      postedAt: job.publishedAt || job.publishedDate || job.updatedAt || job.createdAt,
    }))
    .filter(Boolean);
}

function formatAshbyLocation(job) {
  const location = cleanText(job.locationName);
  const workplaceType = cleanText(job.workplaceType);
  if (/remote/i.test(location)) return location;
  if (/remote/i.test(workplaceType)) return [location, "Remote"].filter(Boolean).join(" - ");
  return location;
}

function leverJobs(company, json) {
  if (!Array.isArray(json)) return null;

  return json
    .map((job) => makeJob(company, "lever", {
      title: job.text,
      url: job.hostedUrl,
      location: job.categories?.location,
      department: job.categories?.department || job.categories?.team,
      postedAt: job.createdAt,
    }))
    .filter(Boolean);
}

function jobsForResponse(company, ats, json, slug) {
  if (ats === "greenhouse") return greenhouseJobs(company, json);
  if (ats === "ashby") return ashbyJobs(company, json, slug);
  if (ats === "lever") return leverJobs(company, json);
  return null;
}

async function scrapePlan(company, ats, slugs) {
  const attempts = [];
  let zeroJobSuccess = null;

  for (const slug of slugs) {
    const endpoint = endpointFor(ats, slug);
    if (!endpoint) continue;

    const response = await fetchJson(endpoint);
    const jobs = response.ok ? jobsForResponse(company, ats, response.json, slug) : null;
    const valid = Array.isArray(jobs);

    attempts.push({
      ats,
      slug,
      endpoint,
      httpStatus: response.status,
      finalUrl: response.finalUrl,
      attempts: response.attempts,
      succeeded: valid,
      jobCount: valid ? jobs.length : 0,
      error: response.error || (valid ? null : "invalid response"),
    });

    if (!valid) continue;

    const result = { ats, slug, endpoint, jobs, attempts };
    if (jobs.length > 0) return result;
    if (!zeroJobSuccess) zeroJobSuccess = result;
  }

  return zeroJobSuccess || { ats, slug: null, endpoint: null, jobs: [], attempts, failed: true };
}

async function fetchAshbyHostedData(slug) {
  const pageUrl = `https://jobs.ashbyhq.com/${encodeURIComponent(slug)}`;
  const response = await fetchText(pageUrl, { accept: "text/html,application/xhtml+xml" });
  if (!response.ok) return { response, json: null, canonicalSlug: slug, error: response.error || `HTTP ${response.status}` };

  const marker = "window.__appData = ";
  const start = response.text.indexOf(marker);
  if (start < 0) return { response, json: null, canonicalSlug: slug, error: "missing Ashby app data" };

  const rawJson = extractBalancedJsonObject(response.text, start + marker.length);
  if (!rawJson) return { response, json: null, canonicalSlug: slug, error: "missing Ashby JSON object" };

  try {
    const json = JSON.parse(rawJson);
    return {
      response,
      json,
      canonicalSlug: validSlug(json?.organization?.hostedJobsPageSlug) || slug,
      error: null,
    };
  } catch {
    return { response, json: null, canonicalSlug: slug, error: "invalid Ashby app data" };
  }
}

function extractBalancedJsonObject(text, startIndex) {
  const start = text.indexOf("{", startIndex);
  if (start < 0) return null;

  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let index = start; index < text.length; index += 1) {
    const char = text[index];

    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (char === "\\") {
        escaped = true;
      } else if (char === '"') {
        inString = false;
      }
      continue;
    }

    if (char === '"') {
      inString = true;
      continue;
    }

    if (char === "{") depth += 1;
    if (char === "}") depth -= 1;

    if (depth === 0) return text.slice(start, index + 1);
  }

  return null;
}

async function scrapeAshbyPlan(company, reportCompany, slugs) {
  const attempts = [];
  let zeroJobSuccess = null;

  for (const slug of slugs) {
    const endpoint = endpointFor("ashby", slug);
    const response = await fetchJson(endpoint);
    let jobs = response.ok ? ashbyJobs(company, response.json, slug) : null;
    let canonicalSlug = slug;
    let source = "api";
    let status = response.status;
    let finalUrl = response.finalUrl;
    let error = response.error || (Array.isArray(jobs) ? null : "invalid response");
    let attemptsCount = response.attempts;

    if (!Array.isArray(jobs)) {
      const hosted = await fetchAshbyHostedData(slug);
      jobs = hosted.json ? ashbyJobs(company, hosted.json, hosted.canonicalSlug) : null;
      canonicalSlug = hosted.canonicalSlug;
      source = "hosted_page_app_data";
      status = hosted.response.status;
      finalUrl = hosted.response.finalUrl;
      error = hosted.error || (Array.isArray(jobs) ? null : "invalid response");
      attemptsCount += hosted.response.attempts;
    }

    if (!Array.isArray(jobs) && reportCompany.careersUrl) {
      const embedded = await fetchAshbyEmbeddedJobsFromCareersPage(company, reportCompany.careersUrl, slug);
      jobs = embedded.jobs;
      source = "careers_page_embedded_jobs";
      status = embedded.response.status;
      finalUrl = embedded.response.finalUrl;
      error = embedded.error || (Array.isArray(jobs) ? null : "invalid response");
      attemptsCount += embedded.response.attempts;
    }

    const valid = Array.isArray(jobs);
    attempts.push({
      ats: "ashby",
      slug,
      endpoint: valid && source === "hosted_page_app_data" ? finalUrl : endpoint,
      source,
      httpStatus: status,
      finalUrl,
      attempts: attemptsCount,
      succeeded: valid,
      jobCount: valid ? jobs.length : 0,
      error,
    });

    if (!valid) continue;

    const result = { ats: "ashby", slug: canonicalSlug, endpoint: attempts.at(-1).endpoint, jobs, attempts };
    if (jobs.length > 0) return result;
    if (!zeroJobSuccess) zeroJobSuccess = result;
  }

  return zeroJobSuccess || { ats: "ashby", slug: null, endpoint: null, jobs: [], attempts, failed: true };
}

async function fetchAshbyEmbeddedJobsFromCareersPage(company, careersUrl, slug) {
  const response = await fetchText(careersUrl, { accept: "text/html,application/xhtml+xml" });
  if (!response.ok) return { response, jobs: null, error: response.error || `HTTP ${response.status}` };

  const jobs = extractAshbyEmbeddedJobs(company, response.text, slug);
  if (!jobs) return { response, jobs: null, error: "missing embedded Ashby jobs" };
  return { response, jobs, error: null };
}

function extractAshbyEmbeddedJobs(company, html, slug) {
  const normalized = cleanText(html)
    .replace(/\\"/g, '"')
    .replace(/\\u002F/gi, "/")
    .replace(/\\u0026/gi, "&");
  const needle = `"jobUrl":"https://jobs.ashbyhq.com/${slug}/`;
  const jobs = [];
  const seenUrls = new Set();
  let searchIndex = 0;

  while (searchIndex < normalized.length) {
    const index = normalized.indexOf(needle, searchIndex);
    if (index < 0) break;
    const objectStart = normalized.lastIndexOf('{"id"', index);
    if (objectStart < 0) break;

    const rawObject = extractBalancedJsonObject(normalized, objectStart);
    searchIndex = index + needle.length;
    if (!rawObject) continue;

    try {
      const parsed = JSON.parse(rawObject);
      if (parsed.isListed === false) continue;

      const job = makeJob(company, "ashby", {
        title: parsed.title,
        url: parsed.jobUrl,
        location: parsed.isRemote && !/remote/i.test(parsed.location || "") ? `${parsed.location || ""} - Remote` : parsed.location,
        department: parsed.department || parsed.team,
        postedAt: parsed.publishedAt || parsed.publishedDate || parsed.updatedAt || parsed.createdAt,
      });

      if (!job || seenUrls.has(job.url)) continue;
      seenUrls.add(job.url);
      jobs.push(job);
    } catch {
      continue;
    }
  }

  return jobs.length > 0 ? jobs : null;
}

function failureReason(attempts, unsupported = null) {
  if (unsupported) return `unsupported ATS: ${unsupported}`;

  const statuses = [...new Set(attempts.map((attempt) => attempt.httpStatus).filter(Boolean))];
  if (statuses.length > 0) return `API returned HTTP ${statuses.join("/")}`;

  const errors = [...new Set(attempts.map((attempt) => attempt.error).filter(Boolean))];
  if (errors.length > 0) return errors.join("; ");

  return "no valid ATS API endpoint found";
}

async function scrapeCompany(reportCompany, company) {
  const plans = await atsPlans(reportCompany, company);
  const allAttempts = [];
  const unsupported = plans.find((plan) => plan.unsupported)?.ats || null;

  for (const plan of plans.filter((candidate) => SUPPORTED_ATS.has(candidate.ats))) {
    const slugs = slugCandidates(reportCompany, company, plan);
    const result = plan.ats === "ashby"
      ? await scrapeAshbyPlan(company, reportCompany, slugs)
      : await scrapePlan(company, plan.ats, slugs);
    allAttempts.push(...result.attempts);

    if (!result.failed) {
      console.log(`✓ ${company.name} — ${result.ats} — ${result.jobs.length} jobs`);
      return {
        id: company.id,
        name: company.name,
        careersUrl: plan.careersUrl || reportCompany.careersUrl,
        requestedCareersUrl: reportCompany.careersUrl,
        ats: result.ats,
        atsSlug: result.slug,
        endpoint: result.endpoint,
        succeeded: true,
        jobCount: result.jobs.length,
        newJobCount: 0,
        errors: [],
        attempts: allAttempts,
        jobs: result.jobs,
      };
    }
  }

  const reason = failureReason(allAttempts, unsupported);
  console.log(`✗ ${company.name} — ${reason}`);
  return {
    id: company.id,
    name: company.name,
    careersUrl: reportCompany.careersUrl,
    requestedCareersUrl: reportCompany.careersUrl,
    ats: null,
    atsSlug: null,
    endpoint: null,
    succeeded: false,
    jobCount: 0,
    newJobCount: 0,
    errors: [reason],
    attempts: allAttempts,
    jobs: [],
  };
}

function mergeJobs(existingJobs, scrapedJobs) {
  const seenUrls = new Set();
  const merged = [];
  const added = [];

  for (const job of existingJobs) {
    const key = normalizeUrl(job?.url);
    if (!key) continue;
    if (seenUrls.has(key)) continue;
    seenUrls.add(key);
    merged.push(job);
  }

  for (const job of scrapedJobs) {
    const key = normalizeUrl(job?.url);
    if (!key || seenUrls.has(key)) continue;
    seenUrls.add(key);
    merged.push(job);
    added.push(job);
  }

  return { merged, added };
}

function updateCompanies(companies, successfulResults) {
  const byId = new Map(successfulResults.map((result) => [result.id, result]));

  return companies.map((company) => {
    const result = byId.get(company.id);
    if (!result) return company;

    return {
      ...company,
      careersUrl: result.careersUrl,
      ats: result.ats,
      atsSlug: result.atsSlug,
    };
  });
}

function summarizeRun(results, addedJobs, allJobs) {
  const successful = results.filter((result) => result.succeeded);
  const failed = results.filter((result) => !result.succeeded);
  const bySource = {};

  for (const job of addedJobs) {
    bySource[job.source] = (bySource[job.source] || 0) + 1;
  }

  return {
    targetCompanies: results.length,
    companiesSucceeded: successful.length,
    companiesFailed: failed.length,
    totalJobsFetched: results.reduce((sum, result) => sum + result.jobCount, 0),
    totalNewJobsAdded: addedJobs.length,
    totalJobsInFile: allJobs.length,
    newJobsBySource: bySource,
  };
}

async function main() {
  const report = JSON.parse(await readFile(CAREERS_REPORT_PATH, "utf8"));
  const companies = JSON.parse(await readFile(COMPANIES_PATH, "utf8"));
  const companiesById = new Map(companies.map((company) => [company.id, company]));
  const targets = report.companies
    .filter((company) => TARGET_STRUCTURE_TYPES.has(company.structureType))
    .map((company) => ({ reportCompany: company, company: companiesById.get(company.id) }))
    .filter(({ company }) => Boolean(company));

  const results = [];

  for (const { reportCompany, company } of targets) {
    results.push(await scrapeCompany(reportCompany, company));
    await sleep(COMPANY_DELAY_MS);
  }

  const scrapedJobs = results.flatMap((result) => result.jobs);
  const existingJobs = await readJsonIfExists(JOBS_PATH, []);
  const { merged: allJobs, added: addedJobs } = mergeJobs(Array.isArray(existingJobs) ? existingJobs : [], scrapedJobs);

  const addedByCompany = new Map();
  for (const job of addedJobs) {
    addedByCompany.set(job.companyId, (addedByCompany.get(job.companyId) || 0) + 1);
  }

  for (const result of results) {
    result.newJobCount = addedByCompany.get(result.id) || 0;
  }

  const successful = results.filter((result) => result.succeeded);
  const failed = results.filter((result) => !result.succeeded);
  const updatedCompanies = updateCompanies(companies, successful);
  const scrapeReports = await readJsonIfExists(SCRAPE_REPORT_PATH, []);
  const reportHistory = Array.isArray(scrapeReports) ? scrapeReports : [scrapeReports];
  const runReport = {
    generatedAt: FETCHED_AT,
    type: "ats_api",
    summary: summarizeRun(results, addedJobs, allJobs),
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

  reportHistory.push(runReport);

  await writeFile(JOBS_PATH, `${JSON.stringify(allJobs, null, 2)}\n`);
  await writeFile(COMPANIES_PATH, `${JSON.stringify(updatedCompanies, null, 2)}\n`);
  await writeFile(SCRAPE_REPORT_PATH, `${JSON.stringify(reportHistory, null, 2)}\n`);

  console.log("");
  console.log("Summary");
  console.log(`Total new jobs added: ${addedJobs.length}`);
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
