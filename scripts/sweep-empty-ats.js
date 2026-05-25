import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";

const COMPANIES_PATH = new URL("../data/companies.json", import.meta.url);
const JOBS_PATH = new URL("../data/jobs.json", import.meta.url);
const SCRAPE_REPORT_PATH = new URL("../data/scrape-report.json", import.meta.url);

const FETCHED_AT = new Date().toISOString();
const REQUEST_TIMEOUT_MS = 8000;
const RETRY_DELAY_MS = 2000;
const USER_AGENT = "meerko-empty-ats-slug-sweep/1.0";
const ATS_ORDER = ["greenhouse", "ashby", "lever"];
const AMBIGUOUS_GENERATED_SLUGS = new Set(["universal"]);

const SLUG_OVERRIDES = {
  // Greenhouse
  "anthropic": { ats: "greenhouse", slug: "anthropic" },
  "vercel": { ats: "greenhouse", slug: "vercel" },
  "calm": { ats: "greenhouse", slug: "calm" },
  "harvey": { ats: "greenhouse", slug: "harvey" },
  "runway": { ats: "greenhouse", slug: "runwayml" },
  "retool": { ats: "greenhouse", slug: "retool" },
  "wiz": { ats: "greenhouse", slug: "wiz-inc" },
  "alltrails": { ats: "greenhouse", slug: "alltrails" },
  "khan-academy": { ats: "greenhouse", slug: "khanacademy" },
  "deel": { ats: "greenhouse", slug: "deel" },
  "stripe": { ats: "greenhouse", slug: "stripe" },
  "doximity": { ats: "greenhouse", slug: "doximity" },
  "lemonade": { ats: "greenhouse", slug: "lemonade" },
  "devoted-health": { ats: "greenhouse", slug: "devotedhealth" },
  "zendesk": { ats: "greenhouse", slug: "zendesk" },
  "hubspot": { ats: "greenhouse", slug: "hubspot" },
  "twilio": { ats: "greenhouse", slug: "twilio" },
  "crowdstrike": { ats: "greenhouse", slug: "crowdstrike" },
  "palo-alto-networks": { ats: "greenhouse", slug: "paloaltonetworks" },
  "mongodb": { ats: "greenhouse", slug: "mongodb" },
  "waymo": { ats: "greenhouse", slug: "waymo" },
  "instacart": { ats: "greenhouse", slug: "instacart" },
  "lyft": { ats: "greenhouse", slug: "lyft" },
  "salesforce": { ats: "greenhouse", slug: "salesforce" },
  "atlassian": { ats: "greenhouse", slug: "atlassian" },
  "riot-games": { ats: "greenhouse", slug: "riotgames" },
  "roblox": { ats: "greenhouse", slug: "roblox" },
  "unity": { ats: "greenhouse", slug: "unity" },
  "ebay": { ats: "greenhouse", slug: "ebay" },
  "pinterest": { ats: "greenhouse", slug: "pinterest" },
  "snap": { ats: "greenhouse", slug: "snap" },
  "snapchat": { ats: "greenhouse", slug: "snap" },
  "bumble": { ats: "greenhouse", slug: "bumble" },
  "stockx": { ats: "greenhouse", slug: "stockx" },
  "fanatics": { ats: "greenhouse", slug: "fanatics" },
  "redfin": { ats: "greenhouse", slug: "redfin" },
  "zillow": { ats: "greenhouse", slug: "zillow" },
  "expedia": { ats: "greenhouse", slug: "expedia" },
  "paramount": { ats: "greenhouse", slug: "paramount" },
  "warner-bros": { ats: "greenhouse", slug: "warnerbros" },
  "disney": { ats: "greenhouse", slug: "disney" },
  "espn": { ats: "greenhouse", slug: "espn" },
  "draftkings": { ats: "greenhouse", slug: "draftkings" },
  "fanduel": { ats: "greenhouse", slug: "fanduel" },
  "illumina": { ats: "greenhouse", slug: "illumina" },
  "genentech": { ats: "greenhouse", slug: "genentech" },
  "sweetgreen": { ats: "greenhouse", slug: "sweetgreen" },
  "chipotle": { ats: "greenhouse", slug: "chipotle" },
  "quizlet": { ats: "greenhouse", slug: "quizlet" },
  "planet-labs": { ats: "greenhouse", slug: "planetlabs" },
  "arcadia": { ats: "greenhouse", slug: "arcadia" },
  "whoop": { ats: "greenhouse", slug: "whoop" },
  "stats-perform": { ats: "greenhouse", slug: "statsperform" },
  "convoy": { ats: "greenhouse", slug: "convoy" },
  "flexport": { ats: "greenhouse", slug: "flexport" },
  "mitre": { ats: "greenhouse", slug: "mitre" },
  "jane-street": { ats: "greenhouse", slug: "janestreet" },
  "d-e-shaw": { ats: "greenhouse", slug: "deshaw" },
  "bloomberg": { ats: "greenhouse", slug: "bloomberg" },
  "yelp": { ats: "greenhouse", slug: "yelp" },
  "hashicorp": { ats: "greenhouse", slug: "hashicorp" },
  "toyota-research-institute": { ats: "greenhouse", slug: "toyotaresearchinstitute" },
  "spacex": { ats: "greenhouse", slug: "spacex" },
  "uber": { ats: "greenhouse", slug: "uber" },
  // Ashby
  "framer": { ats: "ashby", slug: "framer" },
  "whatnot": { ats: "ashby", slug: "whatnot" },
  "scale-ai": { ats: "ashby", slug: "scaleai" },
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

function compactSlug(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/&/g, "and")
    .replace(/[^a-z0-9]+/g, "")
    .slice(0, 80);
}

function normalizedCompanyToken(value) {
  return compactSlug(value);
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
    .replace(/\s+([,;:])/g, "$1")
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

function careersUrlFor(ats, slug) {
  const encoded = encodeURIComponent(slug);

  if (ats === "greenhouse") return `https://job-boards.greenhouse.io/${encoded}`;
  if (ats === "ashby") return `https://jobs.ashbyhq.com/${encoded}`;
  if (ats === "lever") return `https://jobs.lever.co/${encoded}`;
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

function formatAshbyLocation(job) {
  const location = cleanText(job.locationName);
  const workplaceType = cleanText(job.workplaceType);
  if (/remote/i.test(location)) return location;
  if (/remote/i.test(workplaceType)) return [location, "Remote"].filter(Boolean).join(" - ");
  return location;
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

function greenhouseCompanyNames(json) {
  if (!Array.isArray(json?.jobs)) return [];
  return unique(json.jobs.map((job) => job?.company_name).filter(Boolean));
}

function greenhouseBoardMismatchReason(company, json) {
  const boardNames = greenhouseCompanyNames(json);
  if (boardNames.length === 0) return null;

  const expectedTokens = unique([
    company.name,
    company.id,
    company.logoDomain?.split(".")?.[0],
    (() => {
      try {
        return company.website ? new URL(company.website).hostname.replace(/^www\./, "").split(".")[0] : null;
      } catch {
        return null;
      }
    })(),
  ])
    .map(normalizedCompanyToken)
    .filter(Boolean);

  const matches = boardNames.some((name) => {
    const boardToken = normalizedCompanyToken(name);
    return expectedTokens.some((token) => boardToken.includes(token) || token.includes(boardToken));
  });

  if (matches) return null;
  return `greenhouse company_name mismatch: ${boardNames.join(", ")}`;
}

function rejectionReason(company, candidate, json) {
  if (candidate.ats === "greenhouse") {
    const mismatch = greenhouseBoardMismatchReason(company, json);
    if (mismatch) return mismatch;
  }

  if (candidate.source !== "override" && AMBIGUOUS_GENERATED_SLUGS.has(candidate.slug.toLowerCase())) {
    return "ambiguous generated slug";
  }

  if (isAmbiguousFirstWordMatch(company, candidate)) {
    return "ambiguous first-word slug match";
  }

  return null;
}

function generatedSlugVariations(company) {
  const firstWord = cleanText(company.name).split(/\s+/)[0];

  const seen = new Set();
  const variations = [];
  const push = (slug, source) => {
    const cleaned = cleanText(slug);
    if (!cleaned) return;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    variations.push({ slug: cleaned, source });
  };

  push(company.id, "id");
  push(String(company.id || "").replace(/-/g, ""), "id_compact");
  push(slugify(company.name), "name_slug");
  push(compactSlug(company.name), "name_compact");
  push(slugify(firstWord), "first_word");

  return variations;
}

function attemptsForCompany(company) {
  const seen = new Set();
  const attempts = [];
  const push = (ats, slug, source) => {
    if (!ats || !slug) return;
    const key = `${ats}:${slug.toLowerCase()}`;
    if (seen.has(key)) return;
    seen.add(key);
    attempts.push({ ats, slug, source });
  };

  const override = SLUG_OVERRIDES[company.id];
  if (override) push(override.ats, override.slug, "override");

  for (const variation of generatedSlugVariations(company)) {
    for (const ats of ATS_ORDER) {
      push(ats, variation.slug, `generated:${variation.source}`);
    }
  }

  return attempts;
}

function isAmbiguousFirstWordMatch(company, candidate) {
  if (candidate.source !== "generated:first_word") return false;
  const nameWords = cleanText(company.name).split(/\s+/).filter(Boolean);
  return nameWords.length > 1;
}

async function scrapeAttempt(company, candidate) {
  const endpoint = endpointFor(candidate.ats, candidate.slug);
  const response = await fetchJson(endpoint);
  const jobs = response.ok ? jobsForResponse(company, candidate.ats, response.json, candidate.slug) : null;
  const valid = Array.isArray(jobs);
  const rejected = valid && jobs.length > 0 ? rejectionReason(company, candidate, response.json) : null;

  return {
    ...candidate,
    endpoint,
    httpStatus: response.status,
    finalUrl: response.finalUrl,
    attempts: response.attempts,
    succeeded: valid && jobs.length > 0 && !rejected,
    validResponse: valid,
    jobCount: valid ? jobs.length : 0,
    rejected,
    error: response.error || (valid ? null : "invalid response"),
    jobs: valid ? jobs : [],
  };
}

async function sweepCompany(company) {
  const candidates = attemptsForCompany(company);
  const attempts = [];

  for (const candidate of candidates) {
    const attempt = await scrapeAttempt(company, candidate);
    const { jobs, ...attemptReport } = attempt;
    attempts.push(attemptReport);

    if (attempt.succeeded) {
      const careersUrl = careersUrlFor(attempt.ats, attempt.slug);
      console.log(`✓ ${company.name} — ${attempt.ats} (${attempt.slug}) — ${attempt.jobs.length} jobs`);

      return {
        id: company.id,
        name: company.name,
        ats: attempt.ats,
        atsSlug: attempt.slug,
        careersUrl,
        endpoint: attempt.endpoint,
        succeeded: true,
        jobCount: attempt.jobs.length,
        newJobCount: 0,
        attempts,
        jobs: attempt.jobs,
        errors: [],
      };
    }
  }

  console.log(`✗ ${company.name} — no slug matched`);

  return {
    id: company.id,
    name: company.name,
    ats: null,
    atsSlug: null,
    careersUrl: company.careersUrl || null,
    endpoint: null,
    succeeded: false,
    jobCount: 0,
    newJobCount: 0,
    attempts,
    jobs: [],
    errors: ["no slug matched"],
  };
}

function companyJobCounts(jobs) {
  const counts = new Map();

  for (const job of jobs) {
    if (!job?.companyId) continue;
    counts.set(job.companyId, (counts.get(job.companyId) || 0) + 1);
  }

  return counts;
}

function mergeJobs(existingJobs, scrapedJobs) {
  const seenUrls = new Set();
  const merged = [];
  const added = [];

  for (const job of existingJobs) {
    const key = normalizeUrl(job?.url);
    if (!key || seenUrls.has(key)) continue;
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
      ats: result.ats,
      atsSlug: result.atsSlug,
      careersUrl: result.careersUrl,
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
    newlyUnlockedCompanies: successful.map((result) => result.name),
    stillEmptyCompanies: failed.map((result) => result.name),
  };
}

async function appendScrapeReport(report) {
  const existing = await readJsonIfExists(SCRAPE_REPORT_PATH, []);
  const reports = Array.isArray(existing)
    ? [...existing, report]
    : existing
      ? [existing, report]
      : [report];

  await writeFile(SCRAPE_REPORT_PATH, `${JSON.stringify(reports, null, 2)}\n`);
}

async function main() {
  const companies = JSON.parse(await readFile(COMPANIES_PATH, "utf8"));
  const existingJobs = await readJsonIfExists(JOBS_PATH, []);
  const jobCounts = companyJobCounts(Array.isArray(existingJobs) ? existingJobs : []);
  const targets = companies.filter((company) => (jobCounts.get(company.id) || 0) === 0);
  const results = [];

  console.log(`Sweeping ${targets.length} empty companies across Greenhouse, Ashby, and Lever`);
  console.log("");

  for (const company of targets) {
    results.push(await sweepCompany(company));
  }

  const scrapedJobs = results.flatMap((result) => result.jobs);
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
  const runReport = {
    generatedAt: FETCHED_AT,
    type: "empty_ats_slug_sweep",
    source: "greenhouse_ashby_lever",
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

  await writeFile(JOBS_PATH, `${JSON.stringify(allJobs, null, 2)}\n`);
  await writeFile(COMPANIES_PATH, `${JSON.stringify(updatedCompanies, null, 2)}\n`);
  await appendScrapeReport(runReport);

  console.log("");
  console.log("Summary");
  console.log(`Newly unlocked companies: ${successful.length}`);
  for (const result of successful) {
    console.log(`- ${result.name}: ${result.ats} (${result.atsSlug}) — ${result.newJobCount} new jobs`);
  }
  console.log(`Total new jobs: ${addedJobs.length}`);
  console.log(`Still empty companies: ${failed.length}`);
  for (const result of failed) {
    console.log(`- ${result.name}`);
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
