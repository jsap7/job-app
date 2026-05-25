import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { chromium } from "playwright";

const COMPANIES_PATH = new URL("../data/companies.json", import.meta.url);
const CAREERS_REPORT_PATH = new URL("../data/careers-report.json", import.meta.url);
const JOBS_PATH = new URL("../data/jobs.json", import.meta.url);
const SCRAPE_REPORT_PATH = new URL("../data/scrape-report.json", import.meta.url);

const FETCHED_AT = new Date().toISOString();
const SOURCE = "blocked_recovery";
const SOURCE_PLAYWRIGHT = "playwright_blocked";
const REQUEST_TIMEOUT_MS = 15000;
const RETRY_DELAY_MS = 2000;
const COMPANY_DELAY_MS = 500;
const DEFAULT_COMPANY_TIMEOUT_MS = 120000;
const LONG_COMPANY_TIMEOUT_MS = 300000;
const MAX_PAGES = 20;
const AGGRESSIVE_MAX_PAGES = 50;
const NAVIGATION_TIMEOUT_MS = 45000;
const LOWES_NAVIGATION_TIMEOUT_MS = 20000;
const NETWORK_IDLE_TIMEOUT_MS = 15000;
const PAGE_SETTLE_MS = 3000;
const ATS_USER_AGENT = "meerko-blocked-ats-scraper/1.0";
const CHROME_USER_AGENT = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";
const RETRY_FAILED = process.argv.includes("--retry-failed");
const UNDERCOUNT_RETRY_COMPANIES = new Set(["t-mobile", "astrazeneca"]);
const COMPANY_IDS_FILTER = new Set(
  (process.env.COMPANY_IDS || "")
    .split(",")
    .map((id) => id.trim())
    .filter(Boolean),
);

const BLOCKED_COMPANIES = [
  "vercel",
  "goldman-sachs",
  "mastercard",
  "jane-street",
  "bloomberg",
  "oracle",
  "american-airlines",
  "t-mobile",
  "lowes",
  "wayfair",
  "mitre",
  "calm",
  "alltrails",
  "stockx",
  "zillow",
  "twilio",
  "fanduel",
  "astrazeneca",
  "tesla",
  "hashicorp",
  "chegg",
  "quizlet",
];

const ATS_FIRST = {
  vercel: { ats: "greenhouse", slug: "vercel" },
  hashicorp: { ats: "greenhouse", slug: "hashicorp" },
  alltrails: { ats: "greenhouse", slug: "alltrails" },
  calm: { ats: "greenhouse", slug: "calm" },
  twilio: { ats: "greenhouse", slug: "twilio" },
  zillow: { ats: "greenhouse", slug: "zillow" },
  wayfair: { ats: "greenhouse", slug: "wayfair" },
  stockx: { ats: "greenhouse", slug: "stockx" },
  chegg: { ats: "greenhouse", slug: "chegg" },
  quizlet: { ats: "greenhouse", slug: "quizlet" },
  fanduel: { ats: "greenhouse", slug: "fanduel" },
  oracle: { ats: "greenhouse", slug: "oracle" },
  mastercard: { ats: "greenhouse", slug: "mastercard" },
  astrazeneca: { ats: "greenhouse", slug: "astrazeneca" },
  lowes: { ats: "greenhouse", slug: "lowes" },
};

const KNOWN_ATS_FALLBACKS = {
  "jane-street": [{ ats: "greenhouse", slug: "janestreet" }],
  mitre: [{ ats: "greenhouse", slug: "mitre" }],
};

const ATS_SLUG_VARIATIONS = {
  hashicorp: [
    { ats: "greenhouse", slug: "hashicorp" },
    { ats: "greenhouse", slug: "hashicorpinc" },
    { ats: "greenhouse", slug: "hashi" },
  ],
  alltrails: [
    { ats: "greenhouse", slug: "alltrails" },
    { ats: "greenhouse", slug: "alltrailsapp" },
  ],
  zillow: [
    { ats: "greenhouse", slug: "zillow" },
    { ats: "greenhouse", slug: "zillowgroup" },
  ],
  wayfair: [
    { ats: "greenhouse", slug: "wayfair" },
    { ats: "greenhouse", slug: "wayfairinc" },
  ],
  chegg: [
    { ats: "greenhouse", slug: "chegg" },
    { ats: "greenhouse", slug: "chegginc" },
  ],
  quizlet: [
    { ats: "greenhouse", slug: "quizlet" },
    { ats: "greenhouse", slug: "quizletinc" },
  ],
  "t-mobile": [
    { ats: "greenhouse", slug: "tmobile" },
    { ats: "greenhouse", slug: "t-mobile" },
    { ats: "greenhouse", slug: "tmobilecareers" },
  ],
  astrazeneca: [
    { ats: "greenhouse", slug: "astrazeneca" },
    { ats: "greenhouse", slug: "astrazenecacareers" },
  ],
};

const WORKDAY_FALLBACKS = {
  astrazeneca: [
    "https://astrazeneca.wd1.myworkdayjobs.com/AstraZenecaCareers",
    "https://astrazeneca.wd3.myworkdayjobs.com/AstraZenecaCareers",
    "https://astrazeneca.wd5.myworkdayjobs.com/AstraZenecaCareers",
  ],
  lowes: [
    "https://lowes.wd5.myworkdayjobs.com/Lowes_Careers",
  ],
};

const URL_OVERRIDES = {
  tesla: "https://www.tesla.com/careers/search",
  "goldman-sachs": "https://higher.gs.com/roles",
  "jane-street": "https://www.janestreet.com/join-jane-street/open-roles/",
  bloomberg: "https://careers.bloomberg.com/job/search",
  "american-airlines": "https://jobs.aa.com/search-jobs",
  "t-mobile": "https://careers.t-mobile.com/job-search-results/",
  oracle: "https://careers.oracle.com/jobs/",
  mastercard: "https://careers.mastercard.com/us/en/search-results",
  mitre: "https://careers.mitre.org/us/en/search-results",
  lowes: "https://careers.lowes.com/en/jobs",
  astrazeneca: "https://careers.astrazeneca.com/jobs",
};

const PLAYWRIGHT_URL_FALLBACKS = {
  lowes: [
    "https://careers.lowes.com/en/jobs",
    "https://lowes.wd5.myworkdayjobs.com/Lowes_Careers",
  ],
};

const VIEWPORTS = [
  { width: 1440, height: 900 },
  { width: 1920, height: 1080 },
  { width: 1280, height: 800 },
];

const EXTRA_HTTP_HEADERS = {
  Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
  "Accept-Language": "en-US,en;q=0.9",
  "Accept-Encoding": "gzip, deflate, br",
  "Cache-Control": "no-cache",
  Pragma: "no-cache",
};

const SUPPORTED_ATS = new Set(["greenhouse", "ashby", "lever"]);
const ROLE_TEXT_PATTERN = /\b(account|administrator|advisor|agent|analyst|architect|associate|backend|business|claims|client|cloud|consultant|counsel|customer|data|designer|developer|director|engineer|executive|finance|frontend|full[- ]stack|growth|intern|lead|legal|machine learning|manager|marketing|operations|people|principal|product|program|project|qa|quality|recruit|representative|research|sales|scientist|security|senior|software|solutions|specialist|staff|strategy|success|support|systems|technical|technician)\b/i;
const GENERIC_TITLE_PATTERN = /^(about|all jobs|all open positions|apply|apply now|back to jobs|benefits|career|careers|create alert|departments?|explore jobs|find your role|job|jobs|join talent network|learn more|life at\b|locations?|login|open positions|open roles|privacy|read more|search|search jobs|see jobs|see open jobs|see open roles|show less|show more|skip to content|talent network|teams?|view all jobs|view all openings|view all roles|view jobs)$/i;
const GENERIC_PATH_PATTERN = /\/(?:about|benefits|blog|candidate-privacy|career|careers|culture|events?|faq|faqs|how-we-hire|internships?|job-simulations|life-at|locations?|login|people|privacy|students?|teams?|work-life)(?:\/)?$/i;
const JOB_BOARD_LINK_TEXT_PATTERN = /\b(all jobs|apply now|browse jobs|careers? portal|current openings|explore jobs|find jobs|job search|open jobs|open positions|open roles|search jobs|see jobs|see open jobs|see open roles|view all jobs|view all openings|view all roles|view jobs)\b/i;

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

function hashUrl(value) {
  return createHash("sha1").update(String(value || "")).digest("hex").slice(0, 10);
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

function decodeHtml(value) {
  return cleanText(value).replace(/&(#x?[0-9a-f]+|\w+);/gi, (match, entity) => {
    const named = {
      amp: "&",
      apos: "'",
      gt: ">",
      lt: "<",
      nbsp: " ",
      quot: '"',
    };

    const lower = entity.toLowerCase();
    if (named[lower]) return named[lower];
    if (lower.startsWith("#x")) return String.fromCodePoint(Number.parseInt(lower.slice(2), 16));
    if (lower.startsWith("#")) return String.fromCodePoint(Number.parseInt(lower.slice(1), 10));
    return match;
  });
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

function isGenericTitle(value) {
  const text = cleanText(value);
  return !text || text.length < 4 || text.length > 180 || GENERIC_TITLE_PATTERN.test(text);
}

function isLikelyJobTitle(value) {
  const text = cleanText(value);
  if (isGenericTitle(text)) return false;
  if (ROLE_TEXT_PATTERN.test(text)) return true;
  return text.split(/\s+/).length >= 2 && !/\b(benefits|culture|privacy|talent community|talent network|introduce yourself)\b/i.test(text);
}

function isLikelyJobUrl(value, title = "") {
  try {
    const url = new URL(value);
    const host = url.hostname.toLowerCase();
    const path = url.pathname.toLowerCase().replace(/\/+$/, "");
    const pathAndQuery = `${path}${url.search}`;

    if (GENERIC_PATH_PATTERN.test(path)) return false;
    if (/\/(?:benefits|blog|culture|events?|faqs?|job-simulations|life-at|locations?|login|privacy|students?|teams?)\//i.test(path)) return false;
    if (/[?&](?:gh_jid|jobId|job_id|ashby_jid|lever-origin|req(?:uisition)?(?:Id|id)?)=/i.test(url.search)) return true;
    if (/job-boards\.greenhouse\.io|boards\.greenhouse\.io|jobs\.lever\.co|myworkdayjobs\.com|workdayjobs\.com|smartrecruiters\.com|ashbyhq\.com|icims\.com|eightfold\.ai|phenompeople\.com/i.test(host)) return true;
    if (/\/(?:job|jobs|position|positions|opening|openings|role|roles|jobdetail)\//i.test(pathAndQuery)) return true;
    if (/\/careers?\/(?:job|jobs|opening|openings|position|positions|role|roles)\//i.test(pathAndQuery)) return true;
    if (/\/careers?\//i.test(path) && /\b\d{5,}|[a-f0-9-]{16,}\b/i.test(path)) return true;
    if (/\/careers?\//i.test(path) && ROLE_TEXT_PATTERN.test(`${title} ${path.replace(/[-_/]+/g, " ")}`)) return true;
    return false;
  } catch {
    return false;
  }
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

function makeJob(company, source, fields, { strictTitle = false } = {}) {
  const title = decodeHtml(fields.title);
  const url = normalizeUrl(fields.url, fields.baseUrl || fields.url);
  if (!title || !url) return null;
  if (strictTitle && !isLikelyJobTitle(title)) return null;

  const location = cleanText(fields.location) || null;
  const department = cleanText(fields.department) || null;
  const remoteText = `${title} ${location || ""} ${department || ""} ${fields.remoteText || ""}`;

  return {
    id: `${company.id}-${slugify(title)}-${hashUrl(url)}`,
    companyId: company.id,
    title,
    url,
    location,
    department,
    remote: Boolean(fields.remote) || /\b(remote|work from home|wfh)\b/i.test(remoteText),
    postedAt: timestampToIso(fields.postedAt),
    fetchedAt: FETCHED_AT,
    source,
  };
}

function dedupeByUrl(jobs) {
  const seen = new Map();

  for (const job of jobs) {
    const key = normalizeUrl(job?.url, job?.url);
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

async function fetchText(url, {
  accept = "application/json",
  method = "GET",
  headers = {},
  body = null,
  userAgent = ATS_USER_AGENT,
} = {}) {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

    try {
      const response = await fetch(url, {
        method,
        redirect: "follow",
        signal: controller.signal,
        body,
        headers: {
          Accept: accept,
          "User-Agent": userAgent,
          ...headers,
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

async function fetchJson(url, options = {}) {
  const result = await fetchText(url, { accept: "application/json", ...options });
  if (!result.ok) return { ...result, json: null };

  try {
    return { ...result, json: JSON.parse(result.text) };
  } catch {
    return { ...result, json: null, error: "invalid json" };
  }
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

function careersUrlForAts(ats, slug) {
  const encoded = encodeURIComponent(slug);
  if (ats === "greenhouse") return `https://job-boards.greenhouse.io/${encoded}`;
  if (ats === "ashby") return `https://jobs.ashbyhq.com/${encoded}`;
  if (ats === "lever") return `https://jobs.lever.co/${encoded}`;
  return null;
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
  const location = cleanText(job.locationName || job.location);
  const workplaceType = cleanText(job.workplaceType);
  if (/remote/i.test(location)) return location;
  if (/remote/i.test(workplaceType)) return [location, "Remote"].filter(Boolean).join(" - ");
  return location;
}

function ashbyJobs(company, json, slug) {
  const postings = Array.isArray(json?.jobPostings)
    ? json.jobPostings
    : Array.isArray(json?.jobs)
      ? json.jobs
      : json?.jobBoard?.jobPostings;

  if (!Array.isArray(postings)) return null;

  return postings
    .filter((job) => job.jobPostingState === "Listed" || job.isListed === true || job.isListed === undefined)
    .map((job) => makeJob(company, "ashby", {
      title: job.title,
      url: job.externalLink || job.jobUrl || job.url || `https://jobs.ashbyhq.com/${encodeURIComponent(slug)}/${job.id}`,
      location: formatAshbyLocation(job),
      department: job.departmentName || job.teamName || job.department,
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

function atsCandidates(company) {
  const seen = new Set();
  const candidates = [];
  const push = (candidate, source) => {
    if (!candidate?.ats || !candidate?.slug || !SUPPORTED_ATS.has(candidate.ats)) return;
    const key = `${candidate.ats}:${String(candidate.slug).toLowerCase()}`;
    if (seen.has(key)) return;
    seen.add(key);
    candidates.push({ ats: candidate.ats, slug: candidate.slug, source });
  };

  push(ATS_FIRST[company.id], "ats_first");
  for (const candidate of ATS_SLUG_VARIATIONS[company.id] || []) {
    push(candidate, "slug_variation");
  }

  if (SUPPORTED_ATS.has(company.ats) && company.atsSlug) {
    push({ ats: company.ats, slug: company.atsSlug }, "companies.json");
  }

  for (const candidate of KNOWN_ATS_FALLBACKS[company.id] || []) {
    push(candidate, "known_fallback");
  }

  return candidates;
}

async function tryAtsApi(company) {
  const attempts = [];

  for (const candidate of atsCandidates(company)) {
    const endpoint = endpointFor(candidate.ats, candidate.slug);
    if (!endpoint) continue;

    const response = await fetchJson(endpoint);
    const jobs = response.ok ? jobsForResponse(company, candidate.ats, response.json, candidate.slug) : null;
    const valid = Array.isArray(jobs);

    attempts.push({
      ats: candidate.ats,
      slug: candidate.slug,
      source: candidate.source,
      endpoint,
      httpStatus: response.status,
      finalUrl: response.finalUrl,
      attempts: response.attempts,
      succeeded: valid && jobs.length > 0,
      jobCount: valid ? jobs.length : 0,
      error: response.error || (valid ? null : "invalid response"),
    });

    if (valid && jobs.length > 0) {
      return {
        strategy: "ats_api",
        method: candidate.ats,
        ats: candidate.ats,
        atsSlug: candidate.slug,
        careersUrl: careersUrlForAts(candidate.ats, candidate.slug),
        endpoint,
        jobs,
        attempts,
      };
    }
  }

  return { strategy: "ats_api", jobs: [], attempts };
}

function workdayApiUrl(workdayUrl) {
  let parsed;

  try {
    parsed = new URL(workdayUrl);
  } catch {
    return null;
  }

  const tenant = parsed.hostname.split(".")[0];
  const site = parsed.pathname.split("/").filter(Boolean).pop();
  if (!tenant || !site) return null;

  return {
    tenant,
    site,
    origin: parsed.origin,
    apiUrl: `${parsed.origin}/wday/cxs/${tenant}/${site}/jobs`,
  };
}

function workdayPostingUrl(origin, site, posting) {
  if (posting.externalUrl) return normalizeUrl(posting.externalUrl, origin);
  if (!posting.externalPath) return null;

  const cleanPath = String(posting.externalPath).startsWith("/")
    ? posting.externalPath
    : `/${posting.externalPath}`;
  return normalizeUrl(`/en-US/${site}${cleanPath}`, origin);
}

async function scrapeWorkdayUrl(company, workdayUrl) {
  const parsed = workdayApiUrl(workdayUrl);
  const attempts = [];
  const jobs = [];

  if (!parsed) {
    return {
      strategy: "workday_api",
      method: "workday",
      ats: "workday",
      atsSlug: null,
      careersUrl: workdayUrl,
      jobs,
      attempts: [{
        endpoint: workdayUrl,
        succeeded: false,
        jobCount: 0,
        error: "cannot infer Workday tenant/site",
      }],
    };
  }

  for (let pageIndex = 0; pageIndex < AGGRESSIVE_MAX_PAGES; pageIndex += 1) {
    const offset = pageIndex * 20;
    const response = await fetchJson(parsed.apiUrl, {
      method: "POST",
      userAgent: CHROME_USER_AGENT,
      headers: {
        "Content-Type": "application/json",
        "Accept-Language": "en-US,en;q=0.9",
        "Cache-Control": "no-cache",
      },
      body: JSON.stringify({ appliedFacets: {}, limit: 20, offset, searchText: "" }),
    });
    const postings = Array.isArray(response.json?.jobPostings) ? response.json.jobPostings : null;

    attempts.push({
      ats: "workday",
      slug: `${parsed.tenant}/${parsed.site}`,
      endpoint: parsed.apiUrl,
      pageUrl: `${parsed.apiUrl}?offset=${offset}`,
      httpStatus: response.status,
      finalUrl: response.finalUrl,
      attempts: response.attempts,
      succeeded: Boolean(postings),
      jobCount: postings?.length || 0,
      error: response.error || (postings ? null : "invalid response"),
    });

    if (!postings) break;

    const pageJobs = postings
      .map((posting) => makeJob(company, "workday", {
        title: posting.title,
        url: workdayPostingUrl(parsed.origin, parsed.site, posting),
        location: Array.isArray(posting.locationsText) ? posting.locationsText.join(" | ") : posting.locationsText,
        department: posting.timeType || posting.workerSubType,
        postedAt: posting.postedOn || posting.startDate,
      }, { strictTitle: true }))
      .filter(Boolean);

    jobs.push(...pageJobs);
    if (postings.length < 20 || jobs.length >= response.json?.total) break;
  }

  return {
    strategy: "workday_api",
    method: "workday",
    ats: "workday",
    atsSlug: `${parsed.tenant}/${parsed.site}`,
    careersUrl: workdayUrl,
    endpoint: parsed.apiUrl,
    jobs: dedupeByUrl(jobs),
    attempts,
  };
}

async function tryWorkdayApi(company) {
  const attempts = [];

  for (const url of WORKDAY_FALLBACKS[company.id] || []) {
    const result = await scrapeWorkdayUrl(company, url);
    attempts.push(...result.attempts);

    if (result.jobs.length > 0) {
      return { ...result, attempts };
    }
  }

  return { strategy: "workday_api", jobs: [], attempts };
}

async function waitForRenderedJobSignal(page, timeout = NETWORK_IDLE_TIMEOUT_MS) {
  return page.waitForFunction(() => {
    const roleText = /\b(account|administrator|advisor|agent|analyst|architect|associate|backend|business|claims|client|cloud|consultant|counsel|customer|data|designer|developer|director|engineer|executive|finance|frontend|full[- ]stack|growth|intern|lead|legal|machine learning|manager|marketing|operations|people|principal|product|program|project|qa|quality|recruit|representative|research|sales|scientist|security|senior|software|solutions|specialist|staff|strategy|success|support|systems|technical|technician)\b/i;
    const genericTitle = /^(about|all jobs|all open positions|apply|apply now|back to jobs|benefits|career|careers|create alert|departments?|explore jobs|find your role|job|jobs|learn more|life at\b|locations?|login|open positions|open roles|privacy|read more|search|search jobs|see jobs|see open jobs|see open roles|show less|show more|skip to content|teams?|view all jobs|view all openings|view all roles|view jobs)$/i;
    const genericPath = /\/(?:about|benefits|blog|candidate-privacy|career|careers|culture|events?|faq|faqs|how-we-hire|internships?|job-simulations|life-at|locations?|login|people|privacy|students?|teams?|work-life)(?:\/)?$/i;
    const clean = (value) => String(value || "").replace(/\s+/g, " ").trim();

    let matches = 0;
    for (const link of document.querySelectorAll("a[href]")) {
      let url;

      try {
        url = new URL(link.getAttribute("href"), location.href);
      } catch {
        continue;
      }

      const host = url.hostname.toLowerCase();
      const path = url.pathname.toLowerCase().replace(/\/+$/, "");
      const text = clean(link.innerText || link.getAttribute("aria-label") || link.getAttribute("title"));
      const pathText = path.replace(/[-_/]+/g, " ");
      const isKnownBoard = /job-boards\.greenhouse\.io|boards\.greenhouse\.io|jobs\.lever\.co|myworkdayjobs\.com|workdayjobs\.com|smartrecruiters\.com|ashbyhq\.com|icims\.com|eightfold\.ai|phenompeople\.com/i.test(host);
      const isJobPath = /\/(?:job|jobs|position|positions|opening|openings|role|roles|jobdetail)\//i.test(path) || (/\/careers?\//i.test(path) && roleText.test(`${text} ${pathText}`));

      if (genericPath.test(path) || genericTitle.test(text)) continue;
      if ((isKnownBoard || isJobPath) && roleText.test(`${text} ${pathText}`)) matches += 1;
      if (matches >= 3) return true;
    }

    return false;
  }, { timeout });
}

async function settlePage(page, url, { navigationTimeout = NAVIGATION_TIMEOUT_MS } = {}) {
  await page.goto(url, { waitUntil: "domcontentloaded", timeout: navigationTimeout });

  try {
    await page.waitForLoadState("networkidle", { timeout: NETWORK_IDLE_TIMEOUT_MS });
    await waitForRenderedJobSignal(page, 10000).catch(() => {});
    return { networkIdle: true, fallbackWait: false };
  } catch {
    try {
      await waitForRenderedJobSignal(page);
      return { networkIdle: false, fallbackWait: true };
    } catch {
      return { networkIdle: false, fallbackWait: false };
    }
  } finally {
    await page.waitForTimeout(PAGE_SETTLE_MS);
  }
}

async function extractJobsFromPage(page, company) {
  const extracted = await page.evaluate(({ fingerprint }) => {
    const clean = (value) => String(value || "").replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim();
    const roleText = /\b(account|administrator|advisor|agent|analyst|architect|associate|backend|business|claims|client|cloud|consultant|counsel|customer|data|designer|developer|director|engineer|executive|finance|frontend|full[- ]stack|growth|intern|lead|legal|machine learning|manager|marketing|operations|people|principal|product|program|project|qa|quality|recruit|representative|research|sales|scientist|security|senior|software|solutions|specialist|staff|strategy|success|support|systems|technical|technician)\b/i;
    const genericTitle = /^(about|all jobs|all open positions|apply|apply now|back to jobs|benefits|career|careers|create alert|departments?|explore jobs|find your role|job|jobs|learn more|life at\b|locations?|login|open positions|open roles|privacy|read more|search|search jobs|see jobs|see open jobs|see open roles|show less|show more|skip to content|teams?|view all jobs|view all openings|view all roles|view jobs)$/i;
    const genericPath = /\/(?:about|benefits|blog|candidate-privacy|career|careers|culture|events?|faq|faqs|how-we-hire|internships?|job-simulations|life-at|locations?|login|people|privacy|students?|teams?|work-life)(?:\/)?$/i;

    function safeAll(root, selector, max = 2500) {
      if (!selector) return [];
      try {
        return [...(root || document).querySelectorAll(selector)].slice(0, max);
      } catch {
        return [];
      }
    }

    function safeIs(element, selector) {
      if (!element || !selector) return false;
      try {
        return element.matches(selector);
      } catch {
        return false;
      }
    }

    function normalize(href) {
      try {
        const url = new URL(href, location.href);
        if (!/^https?:$/i.test(url.protocol)) return null;
        url.hash = "";
        return url.toString();
      } catch {
        return null;
      }
    }

    function likelyJobUrl(href, title = "") {
      const normalized = normalize(href);
      if (!normalized) return false;

      const url = new URL(normalized);
      const host = url.hostname.toLowerCase();
      const path = url.pathname.toLowerCase().replace(/\/+$/, "");
      const pathAndQuery = `${path}${url.search}`;

      if (genericPath.test(path)) return false;
      if (/\/(?:benefits|blog|culture|events?|faqs?|job-simulations|life-at|locations?|login|privacy|students?|teams?)\//i.test(path)) return false;
      if (/[?&](?:gh_jid|jobId|job_id|ashby_jid|lever-origin|req(?:uisition)?(?:Id|id)?)=/i.test(url.search)) return true;
      if (/job-boards\.greenhouse\.io|boards\.greenhouse\.io|jobs\.lever\.co|myworkdayjobs\.com|workdayjobs\.com|smartrecruiters\.com|ashbyhq\.com|icims\.com|eightfold\.ai|phenompeople\.com/i.test(host)) return true;
      if (/\/(?:job|jobs|position|positions|opening|openings|role|roles|jobdetail)\//i.test(pathAndQuery)) return true;
      if (/\/careers?\/(?:job|jobs|opening|openings|position|positions|role|roles)\//i.test(pathAndQuery)) return true;
      if (/\/careers?\//i.test(path) && /\b\d{5,}|[a-f0-9-]{16,}\b/i.test(path)) return true;
      if (/\/careers?\//i.test(path) && roleText.test(`${title} ${path.replace(/[-_/]+/g, " ")}`)) return true;
      return false;
    }

    function textFromFirst(root, selectors) {
      for (const selector of selectors) {
        const element = safeAll(root, selector, 1)[0];
        const text = clean(element?.innerText || element?.textContent);
        if (text) return text;
      }

      return null;
    }

    function closestContainer(element) {
      if (!element) return null;
      return element.closest('[class*="job-listing" i], [class*="jobListing"], [class*="job-item" i], [class*="job-card" i], [class*="job-post" i], [class*="position-card" i], li, tr, article, [role="listitem"]') || element;
    }

    function linkForElement(element, fp) {
      const candidates = [];
      if (safeIs(element, "a[href]")) candidates.push(element);
      candidates.push(...safeAll(element, fp?.linkSelector));
      candidates.push(...safeAll(element, fp?.titleSelector).filter((candidate) => safeIs(candidate, "a[href]")));
      candidates.push(...safeAll(element, 'a[href*="/job"], a[href*="/jobs/"], a[href*="/careers/"], a[href*="/career/"], a[href*="/position"], a[href*="/opening"], a[href*="/role"], a[href*="job-boards.greenhouse.io"], a[href*="boards.greenhouse.io"], a[href*="jobs.lever.co"], a[href*="myworkdayjobs.com"], a[href*="smartrecruiters.com"], a[href*="ashbyhq.com"]'));
      candidates.push(...safeAll(element, "a[href]"));

      return candidates.find((candidate) => {
        const href = candidate.getAttribute("href");
        const text = clean(candidate.innerText || candidate.getAttribute("aria-label") || candidate.getAttribute("title"));
        return likelyJobUrl(href, text) && !genericTitle.test(text);
      }) || candidates.find((candidate) => likelyJobUrl(candidate.getAttribute("href"))) || null;
    }

    function titleForElement(element, link, fp) {
      const container = closestContainer(element);
      const values = [];

      if (fp?.titleSelector) {
        if (safeIs(container, fp.titleSelector)) values.push(clean(container.innerText || container.textContent));
        values.push(...safeAll(container, fp.titleSelector, 10).map((candidate) => clean(candidate.innerText || candidate.textContent)));
      }

      values.push(
        textFromFirst(container, [
          '[data-automation-id="jobTitle"]',
          '[data-testid*="title" i]',
          '[data-test-id*="title" i]',
          '[class*="job-title" i]',
          '[class*="role-title" i]',
          '[class*="position-title" i]',
          '[class*="title" i]',
          "h1",
          "h2",
          "h3",
          "h4",
          "p.body--medium",
        ]),
        clean(link?.innerText || link?.textContent),
        clean(link?.getAttribute?.("aria-label")),
        clean(link?.getAttribute?.("title")),
      );

      return values
        .map((value) => clean(value).replace(/\s*(apply now|apply)$/i, ""))
        .find((value) => value && value.length >= 4 && value.length <= 180 && !genericTitle.test(value)) || null;
    }

    function headingAbove(element, title) {
      let current = element;

      while (current && current !== document.body) {
        let previous = current.previousElementSibling;

        while (previous) {
          const heading = safeIs(previous, "h1,h2,h3,h4,h5,h6")
            ? previous
            : safeAll(previous, "h1,h2,h3,h4,h5,h6", 1)[0];
          const text = clean(heading?.innerText || heading?.textContent);
          if (text && text !== title && text.length <= 120 && !genericTitle.test(text)) return text;
          previous = previous.previousElementSibling;
        }

        const section = current.closest?.("section, article");
        const sectionHeading = safeAll(section, "h1,h2,h3,h4,h5,h6", 1)[0];
        const sectionText = clean(sectionHeading?.innerText || sectionHeading?.textContent);
        if (sectionText && sectionText !== title && sectionText.length <= 120 && !genericTitle.test(sectionText)) return sectionText;

        current = current.parentElement;
      }

      return null;
    }

    function locationForElement(element, title, department, fp) {
      const container = closestContainer(element);
      const explicit = textFromFirst(container, [
        fp?.locationSelector,
        '[data-automation-id*="location" i]',
        '[data-testid*="location" i]',
        '[data-test-id*="location" i]',
        '[class*="location" i]',
        '[class*="office" i]',
        '[class*="city" i]',
        '[class*="remote" i]',
      ].filter(Boolean));
      if (explicit && explicit !== title && explicit.length <= 180) return explicit;

      const texts = safeAll(container, "p, span, div", 80)
        .map((node) => clean(node.innerText || node.textContent))
        .filter((text, index, values) => {
          if (!text || values.indexOf(text) !== index) return false;
          if (text === title || text === department) return false;
          if (text.length > 180) return false;
          if (/^(apply|apply now|new|full time|part time|posted|posted .+ ago)$/i.test(text)) return false;
          return /\b(remote|hybrid|[A-Z][a-z]+,\s*[A-Z]|United States|United Kingdom|Canada|Germany|India|China|Poland|Netherlands|Armenia|Cyprus|Serbia|Spain|France|Singapore|London|Berlin|New York|San Francisco|Remote)\b/.test(text);
        });

      return texts[0] || null;
    }

    function departmentForElement(element, title) {
      const container = closestContainer(element);
      const explicit = textFromFirst(container, [
        '[data-automation-id*="department" i]',
        '[data-testid*="department" i]',
        '[data-test-id*="department" i]',
        '[class*="department" i]',
        '[class*="team" i]',
        '[class*="category" i]',
      ]);
      if (explicit && explicit !== title && explicit.length <= 120) return explicit;
      return headingAbove(container, title);
    }

    function jobFromElement(element, fp) {
      const link = linkForElement(element, fp);
      if (!link) return null;

      const title = titleForElement(element, link, fp);
      const url = normalize(link.getAttribute("href"));
      if (!title || !url || !likelyJobUrl(url, title)) return null;
      if (genericTitle.test(title) || (!roleText.test(title) && title.split(/\s+/).length < 2)) return null;

      const department = departmentForElement(element, title);
      const locationText = locationForElement(element, title, department, fp);
      const combinedText = clean(`${title} ${locationText || ""} ${department || ""} ${closestContainer(element)?.innerText || ""}`);

      return {
        title,
        url,
        location: locationText,
        department,
        remote: /\bremote\b/i.test(combinedText),
      };
    }

    function jobsFromElements(elements, fp) {
      const jobs = [];
      const seen = new Set();

      for (const element of [...new Set(elements)]) {
        const job = jobFromElement(element, fp);
        if (!job || seen.has(job.url)) continue;
        seen.add(job.url);
        jobs.push(job);
      }

      return jobs;
    }

    const candidates = [];

    if (fingerprint?.jobContainerSelector) {
      const elements = safeAll(document, fingerprint.jobContainerSelector);
      candidates.push({
        source: "fingerprint",
        selector: fingerprint.jobContainerSelector,
        jobs: jobsFromElements(elements, fingerprint),
      });
    }

    if (!candidates.length && (fingerprint?.titleSelector || fingerprint?.linkSelector)) {
      const elements = [
        ...safeAll(document, fingerprint?.titleSelector),
        ...safeAll(document, fingerprint?.linkSelector),
      ];
      candidates.push({
        source: "fingerprint",
        selector: [fingerprint?.titleSelector, fingerprint?.linkSelector].filter(Boolean).join(", "),
        jobs: jobsFromElements(elements, fingerprint),
      });
    }

    const genericCandidates = [
      {
        source: "generic",
        selector: '[data-testid*="job"], [data-testid*="listing"], [data-automation-id*="job"], [data-test-id*="position"]',
        elements: safeAll(document, '[data-testid*="job" i], [data-testid*="listing" i], [data-automation-id*="job" i], [data-qa*="job" i], [data-test-id*="position" i]'),
      },
      {
        source: "generic",
        selector: '[class*="job-listing"], [class*="jobListing"], [class*="job-item"], [class*="job-card"], [class*="job-post"], [class*="position-card"]',
        elements: safeAll(document, '[class*="job-listing" i], [class*="jobListing"], [class*="job-item" i], [class*="job-card" i], [class*="job-post" i], [class*="position-card" i]'),
      },
      {
        source: "generic",
        selector: "li:has(a) within a container that has more than 5 items",
        elements: (() => {
          const results = [];
          const containers = safeAll(document, 'ul, ol, tbody, [role="list"], [class*="list" i], [class*="results" i], [class*="posts" i]');
          for (const container of containers) {
            const items = [...container.children].filter((child) => {
              return safeIs(child, 'li, tr, [role="listitem"], [class*="item" i], [class*="row" i]') && child.querySelector("a[href]");
            });
            if (items.length > 5) results.push(...items);
          }
          return results;
        })(),
      },
      {
        source: "generic",
        selector: 'a[href*="/job"], a[href*="/careers/"], a[href*="/position"], a[href*="/opening"], a[href*="/role"]',
        elements: safeAll(document, 'a[href*="/job"], a[href*="/jobs/"], a[href*="/careers/"], a[href*="/career/"], a[href*="/position"], a[href*="/opening"], a[href*="/role"], a[href*="job-boards.greenhouse.io"], a[href*="boards.greenhouse.io"], a[href*="jobs.lever.co"], a[href*="myworkdayjobs.com"], a[href*="smartrecruiters.com"], a[href*="ashbyhq.com"]'),
      },
    ];

    for (const candidate of genericCandidates) {
      candidates.push({
        source: candidate.source,
        selector: candidate.selector,
        jobs: jobsFromElements(candidate.elements, null),
      });
    }

    const diagnostics = candidates.map((candidate) => ({
      source: candidate.source,
      selector: candidate.selector,
      jobCount: candidate.jobs.length,
    }));
    const firstWithJobs = candidates.find((candidate) => candidate.jobs.length > 0);
    const betterFallback = firstWithJobs?.source === "fingerprint" && firstWithJobs.jobs.length < 3
      ? candidates.find((candidate) => candidate.source !== "fingerprint" && candidate.jobs.length > firstWithJobs.jobs.length)
      : null;
    const chosen = betterFallback || firstWithJobs;

    return {
      jobs: chosen?.jobs || [],
      selectorsUsed: chosen ? [chosen.selector] : [],
      selectorDiagnostics: diagnostics,
    };
  }, { fingerprint: company.fingerprint || null });

  return {
    ...extracted,
    jobs: extracted.jobs
      .map((job) => makeJob(company, SOURCE_PLAYWRIGHT, { ...job, baseUrl: page.url() }, { strictTitle: true }))
      .filter(Boolean),
  };
}

async function currentJobUrls(page, company) {
  const extracted = await extractJobsFromPage(page, company);
  return new Set(extracted.jobs.map((job) => job.url));
}

async function jobBoardLinks(page) {
  return page.evaluate(({ linkTextPattern }) => {
    const pattern = new RegExp(linkTextPattern, "i");
    const current = new URL(location.href);
    const genericPath = /\/(?:about|benefits|blog|candidate-privacy|culture|events?|faq|faqs|how-we-hire|internships?|job-simulations|life-at|locations?|login|people|privacy|students?|teams?|work-life)(?:\/)?$/i;
    const clean = (value) => String(value || "").replace(/\s+/g, " ").trim();

    return [...document.querySelectorAll("a[href]")]
      .map((link) => {
        try {
          const url = new URL(link.getAttribute("href"), location.href);
          url.hash = "";
          const text = clean(link.innerText || link.getAttribute("aria-label") || link.getAttribute("title"));
          return { text, url: url.toString(), host: url.hostname.toLowerCase(), path: url.pathname.toLowerCase() };
        } catch {
          return null;
        }
      })
      .filter(Boolean)
      .filter((link) => {
        const isKnownBoard = /job-boards\.greenhouse\.io|boards\.greenhouse\.io|jobs\.lever\.co|myworkdayjobs\.com|workdayjobs\.com|smartrecruiters\.com|ashbyhq\.com|icims\.com|eightfold\.ai|phenompeople\.com/i.test(link.host);
        const hasStrongText = pattern.test(link.text);
        const hasSpecificJobPath = /\/(?:job|jobs|job-search|careers\/search|openings?|positions?|roles?)(?:\/|$)/i.test(link.path);

        if (link.url === current.toString()) return false;
        if (genericPath.test(link.path) && !hasStrongText) return false;
        if (/\/(?:benefits|culture|privacy|students|teams|interview-guide|locations?)\//i.test(link.path)) return false;
        return isKnownBoard || hasStrongText || hasSpecificJobPath;
      })
      .map((link) => link.url)
      .filter((url, index, values) => values.indexOf(url) === index)
      .slice(0, 3);
  }, { linkTextPattern: JOB_BOARD_LINK_TEXT_PATTERN.source });
}

async function clickPaginationControl(page) {
  const candidates = [
    page.getByRole("button", { name: /show more positions/i }),
    page.getByRole("button", { name: /load more jobs?/i }),
    page.getByRole("button", { name: /load more/i }),
    page.getByRole("button", { name: /^next$/i }),
    page.locator('button[aria-label="next"], button[aria-label="Next"]'),
    page.getByRole("link", { name: /^next$/i }),
  ];

  for (const locator of candidates) {
    const count = await locator.count().catch(() => 0);
    if (count === 0) continue;

    const button = locator.first();
    if (!(await button.isVisible().catch(() => false))) continue;
    if (await button.isDisabled().catch(() => false)) continue;

    try {
      await button.click({ timeout: 10000 });
      await page.waitForTimeout(PAGE_SETTLE_MS);
      return true;
    } catch {
      continue;
    }
  }

  return false;
}

async function scrollForMoreJobs(page, company) {
  const before = await currentJobUrls(page, company);
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await page.waitForTimeout(PAGE_SETTLE_MS);
  const after = await currentJobUrls(page, company);
  return after.size > before.size;
}

function nextUrlForPattern(baseUrl, pattern, pageIndex) {
  if (!pattern || pattern === "none" || pattern === "load_more" || pattern === "cursor") return null;

  const url = new URL(baseUrl);
  if (pattern === "?skip=") url.searchParams.set("skip", String(pageIndex * 100));
  if (pattern === "?page=") url.searchParams.set("page", String(pageIndex + 1));
  if (pattern === "?p=") url.searchParams.set("p", String(pageIndex + 1));
  if (pattern === "?start=") url.searchParams.set("start", String(pageIndex * 20));
  if (pattern === "?from=" || url.searchParams.has("from") || url.pathname.includes("search-results")) {
    url.searchParams.set("from", String(pageIndex * 10));
    if (!url.searchParams.has("s")) url.searchParams.set("s", "1");
  }

  return url.toString();
}

async function scrapeGenericWithPagination(page, company, settleInfo, options = {}) {
  const jobsByUrl = new Map();
  const pageReports = [];
  const selectorsUsed = new Set();
  const errors = [];
  const maxPages = options.maxPages || MAX_PAGES;
  const scrollPasses = options.scrollPasses || 5;
  const aggressive = Boolean(options.aggressive);
  const forcePagePatterns = options.forcePagePatterns || [];
  let pagesScraped = 0;
  let pagesFetched = 1;
  let activeCareersUrl = company.careersUrl;

  async function absorbCurrentPage(pageUrl, paginationMethod) {
    const extracted = await extractJobsFromPage(page, company);
    for (const selector of extracted.selectorsUsed) selectorsUsed.add(selector);

    let newJobCount = 0;
    for (const job of extracted.jobs) {
      if (jobsByUrl.has(job.url)) continue;
      jobsByUrl.set(job.url, job);
      newJobCount += 1;
    }

    pageReports.push({
      pageUrl,
      finalUrl: page.url(),
      paginationMethod,
      jobCount: extracted.jobs.length,
      newJobCount,
      selectorsUsed: extracted.selectorsUsed,
      selectorDiagnostics: extracted.selectorDiagnostics,
    });

    if (newJobCount > 0) pagesScraped += 1;
    return newJobCount;
  }

  let newJobs = await absorbCurrentPage(activeCareersUrl, "initial");

  if (newJobs === 0) {
    const links = await jobBoardLinks(page);
    for (const link of links) {
      try {
        const discoveredSettleInfo = await settlePage(page, link);
        pagesFetched += 1;
        const discoveredJobs = await absorbCurrentPage(link, "discovered_job_board");
        if (discoveredJobs > 0) {
          activeCareersUrl = link;
          settleInfo = { ...settleInfo, discoveredJobBoard: link, discoveredSettleInfo };
          break;
        }
      } catch (error) {
        errors.push(`${link}: ${error?.message || "navigation failed"}`);
      }
    }
  }

  for (let pageIndex = 1; pageIndex < maxPages; pageIndex += 1) {
    const pageUrl = nextUrlForPattern(activeCareersUrl, company.paginationPattern, pageIndex);
    if (!pageUrl) break;

    try {
      await settlePage(page, pageUrl);
      pagesFetched += 1;
      const pageNewJobs = await absorbCurrentPage(pageUrl, `url_${company.paginationPattern}`);
      if (pageNewJobs === 0) break;
    } catch (error) {
      errors.push(`${pageUrl}: ${error?.message || "navigation failed"}`);
      break;
    }
  }

  for (let pageIndex = pageReports.length; pageIndex < maxPages; pageIndex += 1) {
    const clicked = await clickPaginationControl(page);
    if (!clicked) break;

    pagesFetched += 1;
    const clickedJobs = await absorbCurrentPage(page.url(), "button");
    if (clickedJobs === 0 && !aggressive) break;
  }

  if (jobsByUrl.size < 50 || aggressive) {
    let misses = 0;
    for (let scrollIndex = 0; scrollIndex < scrollPasses && pageReports.length < maxPages; scrollIndex += 1) {
      const grew = await scrollForMoreJobs(page, company);
      if (!grew) {
        misses += 1;
        if (!aggressive || misses >= 3) break;
      } else {
        misses = 0;
      }

      pagesFetched += 1;
      const scrollJobs = await absorbCurrentPage(page.url(), "infinite_scroll");
      if (scrollJobs === 0 && !aggressive) break;
    }
  }

  if (jobsByUrl.size > 0 && jobsByUrl.size < 50 && company.paginationPattern === "none" && pageReports.length === 1) {
    for (const pattern of ["?page=", "?skip=", "?start=", "?from="]) {
      const pageUrl = nextUrlForPattern(activeCareersUrl, pattern, 1);
      if (!pageUrl) continue;

      try {
        await settlePage(page, pageUrl);
        pagesFetched += 1;
        const patternJobs = await absorbCurrentPage(pageUrl, `url_${pattern}`);
        if (patternJobs > 0) {
          for (let pageIndex = 2; pageIndex < maxPages; pageIndex += 1) {
            const nextPageUrl = nextUrlForPattern(activeCareersUrl, pattern, pageIndex);
            await settlePage(page, nextPageUrl);
            pagesFetched += 1;
            const pageNewJobs = await absorbCurrentPage(nextPageUrl, `url_${pattern}`);
            if (pageNewJobs === 0) break;
          }
          break;
        }
      } catch {
        // Opportunistic URL-pattern pagination fallback.
      }
    }
  }

  for (const pattern of forcePagePatterns) {
    let misses = 0;

    for (let pageIndex = 1; pageIndex < maxPages; pageIndex += 1) {
      const pageUrl = nextUrlForPattern(activeCareersUrl, pattern, pageIndex);
      if (!pageUrl) break;

      try {
        await settlePage(page, pageUrl);
        pagesFetched += 1;
        const pageNewJobs = await absorbCurrentPage(pageUrl, `forced_url_${pattern}`);
        if (pageNewJobs === 0) {
          misses += 1;
          if (!aggressive || misses >= 5) break;
        } else {
          misses = 0;
        }
      } catch (error) {
        errors.push(`${pageUrl}: ${error?.message || "navigation failed"}`);
        if (!aggressive) break;
      }
    }
  }

  const jobs = [...jobsByUrl.values()];
  if (jobs.length === 0 && errors.length === 0) errors.push("no job listings found after rendered page settled");

  return {
    jobs,
    careersUrl: activeCareersUrl,
    pagesScraped,
    pagesFetched,
    selectorsUsed: [...selectorsUsed],
    pageReports,
    errors,
    settleInfo,
  };
}

function randomViewport() {
  return VIEWPORTS[Math.floor(Math.random() * VIEWPORTS.length)];
}

function playwrightOptionsFor(company) {
  if (company.id === "t-mobile") {
    return {
      aggressive: true,
      maxPages: AGGRESSIVE_MAX_PAGES,
      scrollPasses: AGGRESSIVE_MAX_PAGES,
      forcePagePatterns: ["?page="],
    };
  }

  if (company.id === "astrazeneca") {
    return {
      aggressive: true,
      maxPages: AGGRESSIVE_MAX_PAGES,
      scrollPasses: AGGRESSIVE_MAX_PAGES,
      forcePagePatterns: ["?page=", "?from="],
    };
  }

  return {};
}

async function scrapeWithPlaywright(browser, reportCompany, company) {
  const startingUrl = URL_OVERRIDES[company.id] || reportCompany.careersUrl || company.careersUrl;
  if (!startingUrl) {
    return {
      strategy: "playwright",
      succeeded: false,
      careersUrl: null,
      jobs: [],
      errors: ["missing careers URL"],
      pagesScraped: 0,
      pagesFetched: 0,
      pageReports: [],
      selectorsUsed: [],
      settleInfo: null,
      finalUrl: null,
    };
  }

  const urls = unique([startingUrl, ...(PLAYWRIGHT_URL_FALLBACKS[company.id] || [])]);
  const pageReports = [];
  const errors = [];
  const selectorsUsed = new Set();
  const paginationOptions = playwrightOptionsFor(company);
  let context = null;
  let page = null;
  let lastFinalUrl = "about:blank";
  let lastCareersUrl = startingUrl;

  try {
    context = await browser.newContext({
      userAgent: CHROME_USER_AGENT,
      viewport: randomViewport(),
      extraHTTPHeaders: EXTRA_HTTP_HEADERS,
    });
    page = await context.newPage();
    page.setDefaultTimeout(15000);
    lastFinalUrl = page.url();

    for (const url of urls) {
      const target = {
        ...company,
        ...reportCompany,
        id: company.id,
        name: company.name,
        careersUrl: url,
        paginationPattern: reportCompany.paginationPattern || "none",
        fingerprint: reportCompany.fingerprint || null,
      };
      lastCareersUrl = url;

      try {
        const settleInfo = await settlePage(page, target.careersUrl, {
          navigationTimeout: company.id === "lowes" ? LOWES_NAVIGATION_TIMEOUT_MS : NAVIGATION_TIMEOUT_MS,
        });
        const result = await scrapeGenericWithPagination(page, target, settleInfo, paginationOptions);
        const jobs = dedupeByUrl(result.jobs);
        lastFinalUrl = page.url();
        pageReports.push(...(result.pageReports || []));
        errors.push(...(result.errors || []));
        for (const selector of result.selectorsUsed || []) selectorsUsed.add(selector);

        if (jobs.length === 0) continue;

        return {
          strategy: "playwright",
          method: "playwright",
          succeeded: true,
          careersUrl: result.careersUrl || target.careersUrl,
          requestedUrl: target.careersUrl,
          finalUrl: page.url(),
          jobs,
          jobCount: jobs.length,
          pagesScraped: pageReports.filter((report) => report.newJobCount > 0).length,
          pagesFetched: pageReports.length,
          selectorsUsed: [...selectorsUsed],
          errors,
          pageReports,
          settleInfo: result.settleInfo || null,
        };
      } catch (error) {
        lastFinalUrl = page.url();
        errors.push(`${url}: ${error?.message || "scrape failed"}`);
      }
    }

    if (errors.length === 0) errors.push("0 jobs found");

    return {
      strategy: "playwright",
      method: "playwright",
      succeeded: false,
      careersUrl: lastCareersUrl,
      requestedUrl: startingUrl,
      finalUrl: lastFinalUrl,
      jobs: [],
      jobCount: 0,
      pagesScraped: pageReports.filter((report) => report.newJobCount > 0).length,
      pagesFetched: pageReports.length,
      selectorsUsed: [...selectorsUsed],
      errors,
      pageReports,
      settleInfo: null,
    };
  } catch (error) {
    return {
      strategy: "playwright",
      method: "playwright",
      succeeded: false,
      careersUrl: lastCareersUrl,
      requestedUrl: startingUrl,
      finalUrl: page?.url?.() || lastFinalUrl,
      jobs: [],
      jobCount: 0,
      pagesScraped: 0,
      pagesFetched: 0,
      selectorsUsed: [],
      errors: [error?.message || "scrape failed"],
      pageReports: [],
      settleInfo: null,
    };
  } finally {
    await page?.close?.().catch(() => {});
    await context?.close?.().catch(() => {});
  }
}

function resultForSuccess(company, apiResult, apiAttempts) {
  if (apiResult.strategy === "ats_api") {
    console.log(`✓ ${company.name} — ${apiResult.ats} (${apiResult.atsSlug}) — ${apiResult.jobs.length} jobs`);

    return {
      id: company.id,
      name: company.name,
      strategy: "ats_api",
      method: apiResult.ats,
      ats: apiResult.ats,
      atsSlug: apiResult.atsSlug,
      careersUrl: apiResult.careersUrl,
      endpoint: apiResult.endpoint,
      succeeded: true,
      jobCount: apiResult.jobs.length,
      newJobCount: 0,
      pagesScraped: 0,
      pagesFetched: 0,
      selectorsUsed: [],
      errors: [],
      apiAttempts,
      jobs: apiResult.jobs,
      pageReports: [],
      settleInfo: null,
    };
  }

  if (apiResult.strategy === "workday_api") {
    console.log(`✓ ${company.name} — workday (${apiResult.atsSlug}) — ${apiResult.jobs.length} jobs`);

    return {
      id: company.id,
      name: company.name,
      strategy: "workday_api",
      method: "workday",
      ats: "workday",
      atsSlug: apiResult.atsSlug,
      careersUrl: apiResult.careersUrl,
      endpoint: apiResult.endpoint,
      succeeded: true,
      jobCount: apiResult.jobs.length,
      newJobCount: 0,
      pagesScraped: 0,
      pagesFetched: apiResult.attempts?.length || 0,
      selectorsUsed: [],
      errors: [],
      apiAttempts,
      jobs: apiResult.jobs,
      pageReports: [],
      settleInfo: null,
    };
  }

  console.log(`✓ ${company.name} — playwright — ${apiResult.jobs.length} jobs`);

  return {
    id: company.id,
    name: company.name,
    strategy: "playwright",
    method: "playwright",
    ats: "custom",
    atsSlug: null,
    requestedUrl: apiResult.requestedUrl,
    careersUrl: apiResult.careersUrl,
    finalUrl: apiResult.finalUrl,
    succeeded: true,
    jobCount: apiResult.jobs.length,
    newJobCount: 0,
    pagesScraped: apiResult.pagesScraped || 0,
    pagesFetched: apiResult.pagesFetched || 0,
    selectorsUsed: apiResult.selectorsUsed || [],
    errors: apiResult.errors || [],
    apiAttempts,
    jobs: apiResult.jobs,
    pageReports: apiResult.pageReports || [],
    settleInfo: apiResult.settleInfo || null,
  };
}

function resultForFailure(company, apiAttempts, playwrightResult) {
  const slugAttemptCount = new Set(
    apiAttempts
      .filter((attempt) => SUPPORTED_ATS.has(attempt.ats))
      .map((attempt) => `${attempt.ats}:${attempt.slug}`),
  ).size;
  const logReason = slugAttemptCount > 1 ? "all slug variants failed" : "blocked even with Playwright";
  console.log(`✗ ${company.name} — ${logReason}`);

  return {
    id: company.id,
    name: company.name,
    strategy: "blocked",
    method: "playwright",
    ats: null,
    atsSlug: null,
    requestedUrl: playwrightResult?.requestedUrl || null,
    careersUrl: playwrightResult?.careersUrl || company.careersUrl || null,
    finalUrl: playwrightResult?.finalUrl || null,
    succeeded: false,
    jobCount: 0,
    newJobCount: 0,
    pagesScraped: playwrightResult?.pagesScraped || 0,
    pagesFetched: playwrightResult?.pagesFetched || 0,
    selectorsUsed: playwrightResult?.selectorsUsed || [],
    errors: playwrightResult?.errors?.length ? playwrightResult.errors : ["blocked even with Playwright"],
    apiAttempts,
    jobs: [],
    pageReports: playwrightResult?.pageReports || [],
    settleInfo: playwrightResult?.settleInfo || null,
  };
}

function resultForTimeout(company) {
  const timeoutMs = companyTimeoutMs(company);
  console.log(`✗ ${company.name} — timed out after ${Math.round(timeoutMs / 1000)}s`);

  return {
    id: company.id,
    name: company.name,
    strategy: "timeout",
    method: "timeout",
    ats: null,
    atsSlug: null,
    requestedUrl: company.careersUrl || null,
    careersUrl: company.careersUrl || null,
    finalUrl: null,
    succeeded: false,
    jobCount: 0,
    newJobCount: 0,
    pagesScraped: 0,
    pagesFetched: 0,
    selectorsUsed: [],
    errors: [`timed out after ${timeoutMs}ms`],
    apiAttempts: [],
    jobs: [],
    pageReports: [],
    settleInfo: null,
  };
}

function companyTimeoutMs(company) {
  return UNDERCOUNT_RETRY_COMPANIES.has(company.id) ? LONG_COMPANY_TIMEOUT_MS : DEFAULT_COMPANY_TIMEOUT_MS;
}

async function scrapeCompany(browser, reportCompany, company) {
  const apiResult = await tryAtsApi(company);
  if (apiResult.jobs.length > 0) {
    return resultForSuccess(company, apiResult, apiResult.attempts);
  }

  const workdayResult = await tryWorkdayApi(company);
  const apiAttempts = [...apiResult.attempts, ...workdayResult.attempts];
  if (workdayResult.jobs.length > 0) {
    return resultForSuccess(company, workdayResult, apiAttempts);
  }

  const playwrightResult = await scrapeWithPlaywright(browser, reportCompany, company);
  if (playwrightResult.jobs.length > 0) {
    return resultForSuccess(company, playwrightResult, apiAttempts);
  }

  return resultForFailure(company, apiAttempts, playwrightResult);
}

function mergeJobs(existingJobs, scrapedJobs, replaceBlockedSourceCompanyIds = new Set()) {
  const seenUrls = new Set();
  const merged = [];
  const added = [];

  for (const job of existingJobs) {
    if (job?.source === SOURCE_PLAYWRIGHT && replaceBlockedSourceCompanyIds.has(job.companyId)) continue;
    const key = normalizeUrl(job?.url, job?.url);
    if (!key || seenUrls.has(key)) continue;
    seenUrls.add(key);
    merged.push(job);
  }

  for (const job of scrapedJobs) {
    const key = normalizeUrl(job?.url, job?.url);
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
  const viaAts = results.filter((result) => result.strategy === "ats_api" && result.succeeded);
  const viaWorkday = results.filter((result) => result.strategy === "workday_api" && result.succeeded);
  const viaPlaywright = results.filter((result) => result.strategy === "playwright" && result.succeeded);
  const blocked = results.filter((result) => !result.succeeded);
  const bySource = {};

  for (const job of addedJobs) {
    bySource[job.source] = (bySource[job.source] || 0) + 1;
  }

  return {
    targetCompanies: results.length,
    resolvedViaAtsApi: viaAts.length,
    resolvedViaWorkdayApi: viaWorkday.length,
    resolvedViaPlaywright: viaPlaywright.length,
    stillBlocked: blocked.length,
    totalJobsFetched: results.reduce((sum, result) => sum + result.jobCount, 0),
    totalNewJobsAdded: addedJobs.length,
    totalJobsInFile: allJobs.length,
    newJobsBySource: bySource,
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

function companyJobCounts(jobs) {
  const counts = new Map();

  for (const job of jobs) {
    if (!job?.companyId) continue;
    counts.set(job.companyId, (counts.get(job.companyId) || 0) + 1);
  }

  return counts;
}

function targetIdsForRun(existingJobs) {
  const applyFilter = (ids) => COMPANY_IDS_FILTER.size === 0
    ? ids
    : ids.filter((id) => COMPANY_IDS_FILTER.has(id));

  if (!RETRY_FAILED) return applyFilter(BLOCKED_COMPANIES);

  const counts = companyJobCounts(existingJobs);
  return applyFilter(BLOCKED_COMPANIES.filter((id) => {
    if (UNDERCOUNT_RETRY_COMPANIES.has(id)) return true;
    return (counts.get(id) || 0) === 0;
  }));
}

async function closeBrowser(browser) {
  if (!browser) return;

  try {
    await Promise.race([
      browser.close(),
      sleep(5000).then(() => {
        const process = browser.process?.();
        process?.kill?.("SIGKILL");
      }),
    ]);
  } catch {
    const process = browser.process?.();
    process?.kill?.("SIGKILL");
  }
}

async function main() {
  const careersReport = JSON.parse(await readFile(CAREERS_REPORT_PATH, "utf8"));
  const companies = JSON.parse(await readFile(COMPANIES_PATH, "utf8"));
  const existingJobs = await readJsonIfExists(JOBS_PATH, []);
  const targetIds = targetIdsForRun(Array.isArray(existingJobs) ? existingJobs : []);
  const companiesById = new Map(companies.map((company) => [company.id, company]));
  const reportsById = new Map((careersReport.companies || []).map((company) => [company.id, company]));
  const targets = targetIds.map((id) => ({
    reportCompany: reportsById.get(id) || { id, name: companiesById.get(id)?.name || id, careersUrl: companiesById.get(id)?.careersUrl || null },
    company: companiesById.get(id),
  })).filter(({ company }) => Boolean(company));

  if (targets.length !== targetIds.length) {
    const found = new Set(targets.map(({ company }) => company.id));
    const missing = targetIds.filter((id) => !found.has(id));
    throw new Error(`Missing companies in data/companies.json: ${missing.join(", ")}`);
  }

  console.log(`Processing ${targets.length} blocked companies${RETRY_FAILED ? " in retry-failed mode" : ""}`);

  const results = [];

  for (const { reportCompany, company } of targets) {
    let browser = null;

    try {
      browser = await chromium.launch({
        headless: true,
        args: ["--disable-http2"],
      });
      const scrapePromise = scrapeCompany(browser, reportCompany, company);
      scrapePromise.catch(() => {});
      let timeoutId = null;

      const result = await Promise.race([
        scrapePromise,
        new Promise((resolve) => {
          timeoutId = setTimeout(() => resolve(resultForTimeout(company)), companyTimeoutMs(company));
        }),
      ]);
      clearTimeout(timeoutId);
      results.push(result);
    } finally {
      await closeBrowser(browser);
    }

    await sleep(COMPANY_DELAY_MS);
  }

  const scrapedJobs = dedupeByUrl(results.flatMap((result) => result.jobs));
  const replaceBlockedSourceCompanyIds = RETRY_FAILED
    ? new Set(targets.map(({ company }) => company.id))
    : new Set();
  const { merged: allJobs, added: addedJobs } = mergeJobs(
    Array.isArray(existingJobs) ? existingJobs : [],
    scrapedJobs,
    replaceBlockedSourceCompanyIds,
  );

  const addedByCompany = new Map();
  for (const job of addedJobs) {
    addedByCompany.set(job.companyId, (addedByCompany.get(job.companyId) || 0) + 1);
  }

  for (const result of results) {
    result.newJobCount = addedByCompany.get(result.id) || 0;
  }

  const successful = results.filter((result) => result.succeeded);
  const updatedCompanies = updateCompanies(companies, successful);
  const scrapeReport = {
    generatedAt: FETCHED_AT,
    type: SOURCE,
    source: SOURCE,
    summary: summarizeRun(results, addedJobs, allJobs),
    companies: results.map(reportCompany),
  };

  await writeFile(JOBS_PATH, `${JSON.stringify(allJobs, null, 2)}\n`);
  await writeFile(COMPANIES_PATH, `${JSON.stringify(updatedCompanies, null, 2)}\n`);
  await appendScrapeReport(scrapeReport);

  const summary = scrapeReport.summary;
  console.log("");
  console.log("Summary");
  console.log(`Resolved via ATS API: ${summary.resolvedViaAtsApi}`);
  console.log(`Resolved via Workday API: ${summary.resolvedViaWorkdayApi}`);
  console.log(`Resolved via Playwright: ${summary.resolvedViaPlaywright}`);
  console.log(`Still blocked: ${summary.stillBlocked}`);
  console.log(`Total new jobs: ${summary.totalNewJobsAdded}`);
}

main()
  .then(() => {
    process.exit(0);
  })
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });
