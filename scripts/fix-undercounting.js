import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import * as cheerio from "cheerio";
import { chromium } from "playwright";

const COMPANIES_PATH = new URL("../data/companies.json", import.meta.url);
const JOBS_PATH = new URL("../data/jobs.json", import.meta.url);
const SCRAPE_REPORT_PATH = new URL("../data/scrape-report.json", import.meta.url);

const FETCHED_AT = new Date().toISOString();
const SOURCE = "fix_undercounting";
const REQUEST_TIMEOUT_MS = 30000;
const PLAYWRIGHT_NAVIGATION_TIMEOUT_MS = 45000;
const PLAYWRIGHT_SETTLE_MS = 1500;
const STABLE_EMPTY_PAGES = 2;
const RADANCY_PAGE_DELAY_MS = 50;
const USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36";
const COMPANY_IDS_FILTER = new Set(
  (process.env.COMPANY_IDS || "")
    .split(",")
    .map((id) => id.trim())
    .filter(Boolean),
);
const DRY_RUN = process.env.DRY_RUN === "1" || process.env.DRY_RUN === "true";

const UNDERCOUNT_TARGETS = {
  airbnb: { careersUrl: "https://careers.airbnb.com/positions", expected: 200, issue: "pagination" },
  databricks: { careersUrl: "https://www.databricks.com/company/careers", expected: 300, issue: "pagination" },
  datadog: { careersUrl: "https://careers.datadoghq.com/all-jobs", expected: 400, issue: "pagination" },
  nvidia: { careersUrl: "https://jobs.nvidia.com/careers", expected: 500, issue: "pagination" },
  cloudflare: { careersUrl: "https://www.cloudflare.com/careers/jobs/", expected: 150, issue: "pagination" },
  doordash: { careersUrl: "https://careersatdoordash.com/", expected: 200, issue: "pagination" },
  hubspot: { careersUrl: "https://www.hubspot.com/careers/jobs", expected: 150, issue: "pagination" },
  pinterest: { careersUrl: "https://www.pinterestcareers.com/jobs/", expected: 100, issue: "pagination" },
  citadel: { careersUrl: "https://www.citadel.com/careers/open-positions/", expected: 50, issue: "pagination" },
  etsy: { careersUrl: "https://careers.etsy.com/global/en/search-results", expected: 50, issue: "pagination" },
  "monday-com": { careersUrl: "https://monday.com/careers", expected: 100, issue: "pagination" },
  okta: { careersUrl: "https://www.okta.com/company/careers/", expected: 200, issue: "pagination" },
  shopify: { careersUrl: "https://www.shopify.com/careers", expected: 200, issue: "pagination" },
  "southwest-airlines": { careersUrl: "https://careers.southwestair.com/us/en/search-results", expected: 200, issue: "pagination" },
  starbucks: { careersUrl: "https://careers.starbucks.com/", expected: 300, issue: "pagination" },
  walgreens: { careersUrl: "https://jobs.walgreens.com/en/jobs", expected: 200, issue: "pagination" },
  amazon: { careersUrl: "https://www.amazon.jobs/content/en/job-categories/software-development", expected: 1000, issue: "wrong_url" },
  "lockheed-martin": { careersUrl: "https://www.lockheedmartinjobs.com/search-jobs", expected: 300, issue: "pagination" },
  verizon: { careersUrl: "https://mycareer.verizon.com/jobs/search", expected: 300, issue: "pagination" },
  coursera: { careersUrl: "https://careers.coursera.com/jobs/search", expected: 50, issue: "pagination" },
};

const GREENHOUSE_API_CANDIDATES = {
  datadog: [
    "https://api.greenhouse.io/v1/boards/datadoghq/jobs",
    "https://boards-api.greenhouse.io/v1/boards/datadog/jobs",
    "https://api.greenhouse.io/v1/boards/datadog/jobs",
  ],
  doordash: [
    "https://boards-api.greenhouse.io/v1/boards/doordash/jobs",
    "https://boards-api.greenhouse.io/v1/boards/doordashusa/jobs",
    "https://api.greenhouse.io/v1/boards/doordashusa/jobs",
  ],
  cloudflare: ["https://boards-api.greenhouse.io/v1/boards/cloudflare/jobs"],
  hubspot: [
    "https://boards-api.greenhouse.io/v1/boards/hubspot/jobs",
    "https://boards-api.greenhouse.io/v1/boards/hubspotjobs/jobs",
    "https://api.greenhouse.io/v1/boards/hubspotjobs/jobs",
  ],
  airbnb: ["https://boards-api.greenhouse.io/v1/boards/airbnb/jobs"],
  databricks: ["https://boards-api.greenhouse.io/v1/boards/databricks/jobs"],
  shopify: ["https://boards-api.greenhouse.io/v1/boards/shopify/jobs"],
  okta: ["https://boards-api.greenhouse.io/v1/boards/okta/jobs"],
  pinterest: ["https://boards-api.greenhouse.io/v1/boards/pinterest/jobs"],
  amazon: ["https://boards-api.greenhouse.io/v1/boards/amazon/jobs"],
  coursera: [
    "https://boards-api.greenhouse.io/v1/boards/coursera/jobs",
    "https://api.greenhouse.io/v1/boards/coursera/jobs",
  ],
};

const WORKDAY_TARGETS = {
  nvidia: {
    host: "nvidia.wd5.myworkdayjobs.com",
    tenant: "nvidia",
    site: "NVIDIAExternalCareerSite",
    careersUrl: "https://nvidia.wd5.myworkdayjobs.com/NVIDIAExternalCareerSite",
  },
};

const COMEET_TARGETS = {
  "monday-com": {
    apiUrl: "https://www.comeet.co/careers-api/2.0/company/41.00B/positions?token=14B52C52C67790D3E1296BA37C20&details=true",
  },
};

const RADANCY_TARGETS = {
  "lockheed-martin": {
    searchUrl: "https://www.lockheedmartinjobs.com/search-jobs",
    resultsPath: "/search-jobs/results",
  },
  walgreens: {
    searchUrl: "https://jobs.walgreens.com/en/search-jobs",
    resultsPath: "/en/search-jobs/results",
  },
};

const EIGHTFOLD_TARGETS = {
  starbucks: {
    apiUrl: "https://starbucks.eightfold.ai/api/pcsx/search",
    domain: "starbucks.com",
    careersUrl: "https://starbucks.eightfold.ai/careers?domain=starbucks.com",
  },
};

const PLAYWRIGHT_URL_OVERRIDES = {
  verizon: "https://mycareer.verizon.com/jobs/",
};
const NO_PLAYWRIGHT_FALLBACK_IDS = new Set(["shopify"]);

const GENERIC_TITLE_PATTERN =
  /^(about|all jobs|all open positions|apply|apply now|back to jobs|benefits|career|careers|create alert|departments?|explore jobs|find your role|job|jobs|job details?|learn more|life at\b|locations?|login|open positions|open roles|privacy|read more|search|search jobs|see jobs|see open jobs|see open roles|show less|show more|skip to content|teams?|view all jobs|view all openings|view all roles|view jobs)$/i;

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
  return createHash("sha1").update(String(value)).digest("hex").slice(0, 10);
}

function cleanText(value) {
  return String(value || "")
    .replace(/\u00a0/g, " ")
    .replace(/\s+/g, " ")
    .replace(/\s+([,;:])/g, "$1")
    .trim();
}

function decodeHtml(value) {
  return cleanText(value).replace(/&(#x?[0-9a-f]+|\w+);/gi, (match, entity) => {
    const named = { amp: "&", apos: "'", gt: ">", lt: "<", nbsp: " ", quot: '"' };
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
    const url = new URL(String(value).trim(), baseUrl);
    if (!/^https?:$/i.test(url.protocol)) return null;
    url.hash = "";
    return url.toString();
  } catch {
    return null;
  }
}

function canonicalUrl(value) {
  const normalized = normalizeUrl(value, value);
  if (!normalized) return null;

  try {
    const url = new URL(normalized);
    url.hash = "";
    return url.toString();
  } catch {
    return normalized;
  }
}

function timestampToIso(value) {
  if (!value) return null;
  if (typeof value === "number" && value > 0 && value < 1_000_000_000_000) {
    const date = new Date(value * 1000);
    return Number.isNaN(date.getTime()) ? null : date.toISOString();
  }
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function isLikelyJobTitle(value) {
  const text = cleanText(value);
  if (!text || text.length < 3 || text.length > 180) return false;
  if (GENERIC_TITLE_PATTERN.test(text)) return false;
  return true;
}

function makeJob(company, fields, source = SOURCE) {
  const title = decodeHtml(fields.title);
  const url = normalizeUrl(fields.url, fields.baseUrl || fields.url);
  if (!title || !url || !isLikelyJobTitle(title)) return null;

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
  const seen = new Set();
  const deduped = [];

  for (const job of jobs) {
    const key = canonicalUrl(job?.url);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    deduped.push(job);
  }

  return deduped;
}

async function readJsonIfExists(path, fallback) {
  try {
    return JSON.parse(await readFile(path, "utf8"));
  } catch (error) {
    if (error?.code === "ENOENT") return fallback;
    throw error;
  }
}

async function fetchText(url, options = {}) {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

    try {
      const response = await fetch(url, {
        redirect: "follow",
        ...options,
        signal: controller.signal,
        headers: {
          "user-agent": USER_AGENT,
          accept: "application/json,text/html,application/xhtml+xml,*/*",
          "accept-language": "en-US,en;q=0.9",
          ...(options.headers || {}),
        },
      });
      const text = await response.text();
      clearTimeout(timeout);

      if ((response.status === 429 || response.status >= 500) && attempt === 0) {
        await sleep(1000);
        continue;
      }

      return {
        ok: response.ok,
        status: response.status,
        finalUrl: response.url,
        headers: response.headers,
        text,
      };
    } catch (error) {
      clearTimeout(timeout);
      if (attempt === 0) {
        await sleep(1000);
        continue;
      }

      return {
        ok: false,
        status: null,
        finalUrl: url,
        headers: new Headers(),
        text: "",
        error: error?.name === "AbortError" ? "timeout" : error?.message || "fetch failed",
      };
    }
  }

  return {
    ok: false,
    status: null,
    finalUrl: url,
    headers: new Headers(),
    text: "",
    error: "fetch failed",
  };
}

async function fetchJson(url, options = {}) {
  const response = await fetchText(url, {
    ...options,
    headers: {
      accept: "application/json",
      ...(options.headers || {}),
    },
  });

  try {
    return { ...response, json: JSON.parse(response.text) };
  } catch {
    return { ...response, json: null, error: response.error || "invalid json" };
  }
}

function pageReport(pageUrl, finalUrl, paginationMethod, jobs, newJobCount = jobs.length, selectorsUsed = []) {
  return {
    pageUrl,
    finalUrl,
    paginationMethod,
    jobCount: jobs.length,
    newJobCount,
    selectorsUsed,
  };
}

function greenhouseLocation(job) {
  const locations = [];
  if (job.location?.name) locations.push(job.location.name);
  if (Array.isArray(job.offices)) {
    for (const office of job.offices) {
      if (office?.name && !locations.includes(office.name)) locations.push(office.name);
    }
  }
  return locations.join(" | ") || null;
}

async function scrapeGreenhouseApi(company, apiUrls) {
  if (!apiUrls?.length) return null;

  const attempts = [];

  for (const apiUrl of apiUrls) {
    const response = await fetchJson(apiUrl);
    const jobsData = Array.isArray(response.json?.jobs) ? response.json.jobs : null;
    attempts.push({
      endpoint: apiUrl,
      status: response.status,
      succeeded: Boolean(jobsData),
      jobCount: jobsData?.length || 0,
      error: response.error || null,
    });

    if (!jobsData || jobsData.length === 0) continue;

    const jobs = jobsData
      .map((job) =>
        makeJob(
          company,
          {
            title: job.title,
            url: job.absolute_url,
            location: greenhouseLocation(job),
            department: Array.isArray(job.departments)
              ? job.departments.map((department) => department.name).filter(Boolean).join(" | ")
              : null,
            postedAt: job.updated_at,
          },
          "greenhouse_api",
        ),
      )
      .filter(Boolean);

    return {
      jobs: dedupeByUrl(jobs),
      method: "greenhouse API",
      careersUrl: company.targetCareersUrl,
      errors: [],
      attempts,
      pageReports: [pageReport(apiUrl, response.finalUrl, "greenhouse_api", jobs, jobs.length, ["Greenhouse API"])],
    };
  }

  return {
    jobs: [],
    method: "greenhouse API",
    careersUrl: company.targetCareersUrl,
    errors: attempts.map((attempt) => `${attempt.endpoint}: HTTP ${attempt.status || "failed"}${attempt.error ? ` (${attempt.error})` : ""}`),
    attempts,
    pageReports: attempts.map((attempt) => pageReport(attempt.endpoint, attempt.endpoint, "greenhouse_api", [], 0, ["Greenhouse API"])),
  };
}

async function scrapeDatadogTypesense(company) {
  const endpoint = "https://gk6e3zbyuntvc5dap.a1.typesense.net/collections/careers_alias/documents/search";
  const jobs = [];
  const pageReports = [];
  const seen = new Set();
  let found = null;

  for (let page = 1; ; page += 1) {
    const url = new URL(endpoint);
    url.searchParams.set("q", "*");
    url.searchParams.set("query_by", "title");
    url.searchParams.set("per_page", "250");
    url.searchParams.set("page", String(page));

    const response = await fetchJson(url.toString(), {
      headers: { "x-typesense-api-key": "1Hwq7hntXp211hKvRS3CSI2QSU7w2gFm" },
    });
    const hits = Array.isArray(response.json?.hits) ? response.json.hits : [];
    found = response.json?.found ?? found;

    const pageJobs = hits
      .map((hit) => hit.document)
      .map((job) =>
        makeJob(
          company,
          {
            title: job.title,
            url: job.absolute_url || job.rel_url,
            location: job.location_string,
            department: job.department || job.team,
            postedAt: job.last_mod,
            baseUrl: "https://careers.datadoghq.com",
          },
          "datadog_typesense",
        ),
      )
      .filter(Boolean);

    let newJobCount = 0;
    for (const job of pageJobs) {
      const key = canonicalUrl(job.url);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      jobs.push(job);
      newJobCount += 1;
    }

    pageReports.push(pageReport(url.toString(), response.finalUrl, "typesense_page", pageJobs, newJobCount, ["Datadog Typesense"]));
    if (!response.ok || hits.length === 0 || (found && jobs.length >= found)) break;
  }

  return {
    jobs: dedupeByUrl(jobs),
    method: "Datadog Typesense",
    careersUrl: "https://careers.datadoghq.com/all-jobs",
    errors: jobs.length > 0 ? [] : ["Datadog Typesense returned no jobs"],
    pageReports,
  };
}

function workdayJobUrl(origin, site, externalPath) {
  if (!externalPath) return null;
  if (/^https?:\/\//i.test(externalPath)) return externalPath;
  return normalizeUrl(`/en-US/${site}${externalPath}`, origin);
}

async function scrapeWorkdayApi(company, config) {
  const origin = `https://${config.host}`;
  const apiUrl = `${origin}/wday/cxs/${config.tenant}/${config.site}/jobs`;
  const jobs = [];
  const pageReports = [];
  const seen = new Set();
  let total = null;

  for (let offset = 0; ; offset += 20) {
    const response = await fetchJson(apiUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ appliedFacets: {}, limit: 20, offset, searchText: "" }),
    });
    const postings = Array.isArray(response.json?.jobPostings) ? response.json.jobPostings : [];
    total = response.json?.total ?? total;

    const pageJobs = postings
      .map((posting) =>
        makeJob(
          company,
          {
            title: posting.title,
            url: workdayJobUrl(origin, config.site, posting.externalPath),
            location: Array.isArray(posting.locationsText) ? posting.locationsText.join(" | ") : posting.locationsText,
            department: Array.isArray(posting.bulletFields) ? posting.bulletFields.join(" | ") : null,
            postedAt: posting.startDate || posting.postedOn,
          },
          "workday_api",
        ),
      )
      .filter(Boolean);

    let newJobCount = 0;
    for (const job of pageJobs) {
      const key = canonicalUrl(job.url);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      jobs.push(job);
      newJobCount += 1;
    }

    pageReports.push(pageReport(`${apiUrl}#offset=${offset}`, response.finalUrl, "workday_api_offset", pageJobs, newJobCount, [`Workday ${config.tenant}/${config.site}`]));

    if (!response.ok || postings.length === 0 || postings.length < 20 || (total && jobs.length >= total)) break;
  }

  return {
    jobs: dedupeByUrl(jobs),
    method: "Workday API",
    careersUrl: config.careersUrl || company.targetCareersUrl,
    errors: jobs.length > 0 ? [] : [`${apiUrl}: no jobs returned`],
    pageReports,
  };
}

async function scrapeAmazon(company) {
  const jobs = [];
  const pageReports = [];
  const seen = new Set();
  let total = null;

  for (let offset = 0; ; offset += 100) {
    const url = new URL("https://www.amazon.jobs/en/search.json");
    url.searchParams.set("base_query", "software engineer");
    url.searchParams.set("loc_query", "");
    url.searchParams.set("result_limit", "100");
    url.searchParams.set("offset", String(offset));

    const response = await fetchJson(url.toString());
    const postings = Array.isArray(response.json?.jobs) ? response.json.jobs : [];
    total = response.json?.hits ?? total;

    const pageJobs = postings
      .map((posting) =>
        makeJob(
          company,
          {
            title: posting.title,
            url: normalizeUrl(posting.job_path, "https://www.amazon.jobs"),
            location: posting.location,
            department: posting.job_category || posting.job_family,
            postedAt: posting.posted_date,
          },
          "amazon_search_api",
        ),
      )
      .filter(Boolean);

    let newJobCount = 0;
    for (const job of pageJobs) {
      const key = canonicalUrl(job.url);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      jobs.push(job);
      newJobCount += 1;
    }

    pageReports.push(pageReport(url.toString(), response.finalUrl, "amazon_search_json_offset", pageJobs, newJobCount, ["Amazon search.json"]));

    if (!response.ok || postings.length === 0 || postings.length < 100 || (total && jobs.length >= total)) break;
  }

  return {
    jobs: dedupeByUrl(jobs),
    method: "Amazon search API",
    careersUrl: "https://www.amazon.jobs/en/search?base_query=software+engineer&loc_query=&job_count=10&result_limit=100",
    errors: jobs.length > 0 ? [] : ["Amazon search API returned no jobs"],
    pageReports,
  };
}

function formatComeetLocation(location) {
  if (!location) return null;
  const parts = [location.city || location.name, location.state, location.country].filter(Boolean);
  const value = parts.join(", ");
  return location.is_remote ? [value, "Remote"].filter(Boolean).join(" | ") : value || null;
}

async function scrapeComeet(company, config) {
  const response = await fetchJson(config.apiUrl);
  const postings = Array.isArray(response.json) ? response.json : [];
  const jobs = postings
    .map((posting) =>
      makeJob(
        company,
        {
          title: posting.name,
          url: posting.url_active_page || posting.url_comeet_hosted_page || posting.url_recruit_hosted_page,
          location: formatComeetLocation(posting.location),
          department: posting.department,
          remote: posting.location?.is_remote,
        },
        "comeet_api",
      ),
    )
    .filter(Boolean);

  return {
    jobs: dedupeByUrl(jobs),
    method: "Comeet API",
    careersUrl: company.targetCareersUrl,
    errors: jobs.length > 0 ? [] : [`${config.apiUrl}: no jobs returned`],
    pageReports: [pageReport(config.apiUrl, response.finalUrl, "comeet_api", jobs, jobs.length, ["Comeet API"])],
  };
}

async function mapLimited(items, concurrency, mapper) {
  const results = new Array(items.length);
  let nextIndex = 0;

  async function worker() {
    while (nextIndex < items.length) {
      const index = nextIndex;
      nextIndex += 1;
      results[index] = await mapper(items[index], index);
    }
  }

  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, () => worker()));
  return results;
}

function eightfoldUrl(config, start) {
  const url = new URL(config.apiUrl);
  url.searchParams.set("domain", config.domain);
  url.searchParams.set("query", "");
  url.searchParams.set("location", "");
  url.searchParams.set("start", String(start));
  return url.toString();
}

async function fetchEightfoldPage(company, config, start) {
  const url = eightfoldUrl(config, start);
  const response = await fetchJson(url, {
    headers: {
      referer: config.careersUrl,
    },
  });
  const positions = Array.isArray(response.json?.data?.positions) ? response.json.data.positions : [];
  const jobs = positions
    .map((position) =>
      makeJob(
        company,
        {
          title: position.name,
          url: position.positionUrl,
          baseUrl: "https://starbucks.eightfold.ai",
          location: Array.isArray(position.standardizedLocations)
            ? position.standardizedLocations.join(" | ")
            : Array.isArray(position.locations)
              ? position.locations.join(" | ")
              : null,
          department: position.department,
          postedAt: position.postedTs || position.creationTs,
          remote: /remote/i.test(position.workLocationOption || ""),
        },
        "eightfold_api",
      ),
    )
    .filter(Boolean);

  return {
    start,
    total: response.json?.data?.count || null,
    jobs,
    report: pageReport(url, response.finalUrl, "eightfold_api_start", jobs, jobs.length, ["Eightfold PCSX search API"]),
    error: response.ok ? null : `${url}: HTTP ${response.status || "failed"}`,
  };
}

async function scrapeEightfold(company, config) {
  const firstPage = await fetchEightfoldPage(company, config, 0);
  const total = firstPage.total || firstPage.jobs.length;
  const starts = [];
  for (let start = 10; start < total; start += 10) starts.push(start);

  const rest = await mapLimited(starts, 12, (start) => fetchEightfoldPage(company, config, start));
  const pages = [firstPage, ...rest].sort((a, b) => a.start - b.start);
  const jobs = dedupeByUrl(pages.flatMap((page) => page.jobs));
  const errors = pages.map((page) => page.error).filter(Boolean);

  return {
    jobs,
    method: "Eightfold API",
    careersUrl: config.careersUrl,
    errors: jobs.length > 0 ? errors : [...errors, "Eightfold API returned no jobs"],
    pageReports: pages.map((page) => page.report),
  };
}

function shopifyTitleFromHref(href) {
  const path = new URL(href).pathname.split("/").filter(Boolean).pop() || "";
  const slug = path.replace(/_[0-9a-f-]{36}$/i, "");
  return slug
    .replace(/-/g, " ")
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function splitShopifyText(href, text) {
  const fallbackTitle = shopifyTitleFromHref(href);
  const cleaned = cleanText(text);
  if (!cleaned) return { title: fallbackTitle, location: null };

  const remoteIndex = cleaned.search(/\bRemote\b/);
  if (remoteIndex > 2) {
    return {
      title: cleanText(cleaned.slice(0, remoteIndex)) || fallbackTitle,
      location: cleanText(cleaned.slice(remoteIndex)) || null,
    };
  }

  return { title: cleaned || fallbackTitle, location: null };
}

async function scrapeShopifyStatic(company) {
  const url = "https://www.shopify.com/careers";
  const response = await fetchText(url);
  const $ = cheerio.load(response.text);
  const jobs = [];

  $('a[href*="/careers/"]').each((_, anchor) => {
    const href = normalizeUrl($(anchor).attr("href"), response.finalUrl);
    if (!href || !/_[0-9a-f-]{36}/i.test(href)) return;
    const { title, location } = splitShopifyText(href, $(anchor).text());
    const job = makeJob(company, { title, url: href, location }, "shopify_static");
    if (job) jobs.push(job);
  });

  const deduped = dedupeByUrl(jobs);
  return {
    jobs: deduped,
    method: "Shopify static jobs",
    careersUrl: url,
    errors: deduped.length > 0 ? [] : [`${url}: no Shopify job links found`],
    pageReports: [pageReport(url, response.finalUrl, "shopify_static_html", deduped, deduped.length, ['a[href*="/careers/"]'])],
  };
}

function extractRadancyJobsFromHtml(company, html, baseUrl) {
  const $ = cheerio.load(html);
  const jobs = [];

  $('#search-results-list li a[href*="/job/"], a[href*="/job/"][data-job-id]').each((_, anchor) => {
    const $anchor = $(anchor);
    const url = normalizeUrl($anchor.attr("href"), baseUrl);
    const title =
      cleanText($anchor.find(".job-title").first().text()) ||
      cleanText($anchor.find("h1,h2,h3").first().text()) ||
      cleanText($anchor.text());
    const location = cleanText($anchor.find(".job-location").first().text()) || null;
    const postedAt = cleanText($anchor.find(".job-date-posted").first().text()).replace(/^Date Posted:\s*/i, "") || null;
    const job = makeJob(company, { title, url, location, postedAt }, "radancy_api");
    if (job) jobs.push(job);
  });

  return dedupeByUrl(jobs);
}

function radancyParams(page, recordsPerPage, totalPages) {
  return {
    ActiveFacetID: 0,
    CurrentPage: page,
    RecordsPerPage: recordsPerPage,
    TotalPages: totalPages,
    Distance: 50,
    Keywords: "",
    Location: "",
    ShowRadius: false,
    IsPagination: page > 1 ? "True" : "False",
    CustomFacetName: "",
    FacetTerm: "",
    FacetType: 0,
    SearchResultsModuleName: "Search Results",
    SortCriteria: 0,
    SortDirection: 0,
    SearchType: 5,
    KeywordType: "",
    LocationType: "",
    LocationPath: "",
    OrganizationIds: "",
    SearchResultType: 1,
  };
}

async function scrapeRadancy(company, config) {
  const initial = await fetchText(config.searchUrl);
  const $ = cheerio.load(initial.text);
  const searchResults = $("#search-results").first();
  const totalPages = Number.parseInt(searchResults.attr("data-total-pages") || "1", 10) || 1;
  const recordsPerPage = Number.parseInt(searchResults.attr("data-records-per-page") || "15", 10) || 15;
  const jobs = [];
  const seen = new Set();
  const pageReports = [];

  function absorb(pageJobs, pageUrl, finalUrl, method) {
    let newJobCount = 0;
    for (const job of pageJobs) {
      const key = canonicalUrl(job.url);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      jobs.push(job);
      newJobCount += 1;
    }
    pageReports.push(pageReport(pageUrl, finalUrl, method, pageJobs, newJobCount, ["Radancy search results"]));
    return newJobCount;
  }

  absorb(extractRadancyJobsFromHtml(company, initial.text, initial.finalUrl), config.searchUrl, initial.finalUrl, "radancy_initial");

  const pages = [];
  for (let page = 2; page <= totalPages; page += 1) pages.push(page);

  const fetchedPages = await mapLimited(pages, 8, async (page) => {
    const url = new URL(config.resultsPath, config.searchUrl);
    const params = new URLSearchParams(radancyParams(page, recordsPerPage, totalPages));
    const response = await fetchJson(`${url.toString()}?${params.toString()}`, {
      headers: {
        "x-requested-with": "XMLHttpRequest",
        referer: config.searchUrl,
      },
    });
    const html = typeof response.json?.results === "string" ? response.json.results : "";
    const pageJobs = extractRadancyJobsFromHtml(company, html, config.searchUrl);
    await sleep(RADANCY_PAGE_DELAY_MS);
    return { page, pageJobs, pageUrl: `${url.toString()}?${params.toString()}`, finalUrl: response.finalUrl };
  });

  for (const fetchedPage of fetchedPages.sort((a, b) => a.page - b.page)) {
    absorb(fetchedPage.pageJobs, fetchedPage.pageUrl, fetchedPage.finalUrl, "radancy_ajax_page");
  }

  return {
    jobs: dedupeByUrl(jobs),
    method: "Radancy API",
    careersUrl: config.searchUrl,
    errors: jobs.length > 0 ? [] : [`${config.searchUrl}: no Radancy jobs found`],
    pageReports,
  };
}

function combineResults(primary, fallback) {
  if (!primary) return fallback;
  if (!fallback || fallback.jobs.length === 0) return primary;

  const jobs = dedupeByUrl([...primary.jobs, ...fallback.jobs]);
  const primaryUrls = new Set(primary.jobs.map((job) => canonicalUrl(job.url)).filter(Boolean));
  const fallbackAdds = fallback.jobs.filter((job) => {
    const key = canonicalUrl(job.url);
    return key && !primaryUrls.has(key);
  }).length;

  return {
    jobs,
    method: fallbackAdds > 0 ? `${primary.method} + ${fallback.method}` : primary.method,
    careersUrl: fallbackAdds > 0 ? fallback.careersUrl || primary.careersUrl : primary.careersUrl,
    errors: [...(primary.errors || []), ...(fallback.errors || [])],
    attempts: [...(primary.attempts || []), ...(fallback.attempts || [])],
    pageReports: [...(primary.pageReports || []), ...(fallback.pageReports || [])],
  };
}

function shouldTryPlaywrightFallback(company, result, target) {
  if (NO_PLAYWRIGHT_FALLBACK_IDS.has(company.id)) return false;
  if (!result || result.jobs.length === 0) return true;
  if (result.jobs.length >= target.expected) return false;
  return result.jobs.length < Math.max(50, Math.floor(target.expected * 0.85));
}

async function scrapeKnownSurfaces(company, target) {
  let result = null;

  const greenhouseResult = await scrapeGreenhouseApi(company, GREENHOUSE_API_CANDIDATES[company.id]);
  if (greenhouseResult?.jobs.length > 0) result = greenhouseResult;

  if (company.id === "datadog" && (!result || result.jobs.length === 0)) {
    result = combineResults(result, await scrapeDatadogTypesense(company));
  }

  if (WORKDAY_TARGETS[company.id]) {
    result = combineResults(result, await scrapeWorkdayApi(company, WORKDAY_TARGETS[company.id]));
  }

  if (company.id === "amazon") {
    result = combineResults(result, await scrapeAmazon(company));
  }

  if (COMEET_TARGETS[company.id]) {
    result = combineResults(result, await scrapeComeet(company, COMEET_TARGETS[company.id]));
  }

  if (EIGHTFOLD_TARGETS[company.id]) {
    result = combineResults(result, await scrapeEightfold(company, EIGHTFOLD_TARGETS[company.id]));
  }

  if (company.id === "shopify" && (!result || result.jobs.length === 0)) {
    result = combineResults(result, await scrapeShopifyStatic(company));
  }

  if (RADANCY_TARGETS[company.id]) {
    result = combineResults(result, await scrapeRadancy(company, RADANCY_TARGETS[company.id]));
  }

  if (!result && greenhouseResult) return greenhouseResult;
  return result;
}

function jobishUrl(value, title = "") {
  const normalized = normalizeUrl(value, value);
  if (!normalized) return false;

  try {
    const url = new URL(normalized);
    const host = url.hostname.toLowerCase();
    const path = url.pathname.toLowerCase();
    const search = url.search.toLowerCase();

    if (/\/(?:benefits|blog|culture|events?|faqs?|job-alert|life-at|locations?|login|privacy|students?|teams?)\//i.test(path)) return false;
    if (/(job-boards|boards)\.greenhouse\.io|jobs\.lever\.co|myworkdayjobs\.com|workdayjobs\.com|ashbyhq\.com|smartrecruiters\.com|icims\.com|brassring\.com|comeet\.com/i.test(host)) return true;
    if (/[?&](?:gh_jid|ashby_jid|jobId|job_id|req(?:uisition)?(?:Id|id)?|jobSeqNo)=/i.test(search)) return true;
    if (/\/(?:job|jobs|position|positions|opening|openings|opportunities|role|roles)\//i.test(path)) return true;
    if (/\/careers?\//i.test(path) && /(?:job|jobs|position|positions|opening|openings|opportunities|role|roles)/i.test(path)) return true;
    if (/\/careers?\//i.test(path) && /(?:\d{4,}|[a-f0-9-]{16,}|r-\d+)/i.test(`${path}${search}`) && !GENERIC_TITLE_PATTERN.test(title)) return true;
    return false;
  } catch {
    return false;
  }
}

async function extractJobsFromPage(page, company) {
  const extracted = await page.evaluate(({ genericTitleSource }) => {
    const genericTitle = new RegExp(genericTitleSource, "i");
    const clean = (value) => String(value || "").replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim();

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

    function isJobUrl(href, title = "") {
      const normalized = normalize(href);
      if (!normalized) return false;
      const url = new URL(normalized);
      const host = url.hostname.toLowerCase();
      const path = url.pathname.toLowerCase();
      const search = url.search.toLowerCase();
      if (/\/(?:benefits|blog|culture|events?|faqs?|job-alert|life-at|locations?|login|privacy|students?|teams?)\//i.test(path)) return false;
      if (/(job-boards|boards)\.greenhouse\.io|jobs\.lever\.co|myworkdayjobs\.com|workdayjobs\.com|ashbyhq\.com|smartrecruiters\.com|icims\.com|brassring\.com|comeet\.com/i.test(host)) return true;
      if (/[?&](?:gh_jid|ashby_jid|jobId|job_id|req(?:uisition)?(?:Id|id)?|jobSeqNo)=/i.test(search)) return true;
      if (/\/(?:job|jobs|position|positions|opening|openings|opportunities|role|roles)\//i.test(path)) return true;
      if (/\/careers?\//i.test(path) && /(?:job|jobs|position|positions|opening|openings|opportunities|role|roles)/i.test(path)) return true;
      if (/\/careers?\//i.test(path) && /(?:\d{4,}|[a-f0-9-]{16,}|r-\d+)/i.test(`${path}${search}`) && !genericTitle.test(title)) return true;
      return false;
    }

    function closestContainer(element) {
      return (
        element.closest(
          '[data-job-id], [data-jobid], [data-ph-at-job-title-text], [class*="job-listing" i], [class*="job-item" i], [class*="job-card" i], [class*="job-post" i], [class*="position-card" i], [class*="opening" i], li, tr, article, [role="listitem"]',
        ) || element
      );
    }

    function firstText(root, selectors) {
      for (const selector of selectors) {
        let element = null;
        try {
          element = root.querySelector(selector);
        } catch {
          element = null;
        }
        const text = clean(element?.innerText || element?.textContent || element?.getAttribute?.("data-ph-at-job-title-text"));
        if (text) return text;
      }
      return null;
    }

    function linkFor(element) {
      const container = closestContainer(element);
      const candidates = [];
      if (element.matches?.("a[href]")) candidates.push(element);
      candidates.push(...container.querySelectorAll?.("a[href]"));

      return candidates.find((link) => {
        const text = clean(link.innerText || link.getAttribute("aria-label") || link.getAttribute("title"));
        return isJobUrl(link.getAttribute("href"), text);
      });
    }

    function titleFor(element, link) {
      const container = closestContainer(element);
      const values = [
        firstText(container, [
          '[data-automation-id="jobTitle"]',
          '[data-ph-at-job-title-text]',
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
        ]),
        clean(link?.innerText || link?.textContent),
        clean(link?.getAttribute?.("aria-label")),
        clean(link?.getAttribute?.("title")),
      ];

      return (
        values
          .map((value) => clean(value).replace(/\s*(apply now|apply)$/i, ""))
          .find((value) => value && value.length >= 3 && value.length <= 180 && !genericTitle.test(value)) || null
      );
    }

    function locationFor(element, title) {
      const container = closestContainer(element);
      const explicit = firstText(container, [
        '[data-automation-id*="location" i]',
        '[data-ph-at-job-location-text]',
        '[data-testid*="location" i]',
        '[data-test-id*="location" i]',
        '[class*="location" i]',
        '[class*="office" i]',
        '[class*="city" i]',
        '[class*="remote" i]',
      ]);
      if (explicit && explicit !== title && explicit.length <= 180) return explicit;

      const texts = [...container.querySelectorAll?.("p, span, div") || []]
        .map((node) => clean(node.innerText || node.textContent))
        .filter((text, index, values) => {
          if (!text || values.indexOf(text) !== index) return false;
          if (text === title) return false;
          if (text.length > 180) return false;
          return /\b(remote|hybrid|[A-Z][a-z]+,\s*[A-Z]{2}|United States|United Kingdom|Canada|Germany|India|China|Poland|Netherlands|Spain|France|Singapore|London|Berlin|New York|San Francisco|Seattle|Austin|Chicago|Toronto|Dublin)\b/.test(text);
        });
      return texts[0] || null;
    }

    function departmentFor(element, title) {
      const container = closestContainer(element);
      const explicit = firstText(container, [
        '[data-automation-id*="department" i]',
        '[data-testid*="department" i]',
        '[data-test-id*="department" i]',
        '[class*="department" i]',
        '[class*="team" i]',
        '[class*="category" i]',
      ]);
      if (explicit && explicit !== title && explicit.length <= 120) return explicit;
      return null;
    }

    const candidates = [
      ...document.querySelectorAll(
        '[data-job-id], [data-jobid], [data-ph-at-job-title-text], [data-testid*="job" i], [data-testid*="listing" i], [data-automation-id*="job" i], [data-test-id*="position" i], [class*="job-listing" i], [class*="job-item" i], [class*="job-card" i], [class*="job-post" i], [class*="position-card" i], [class*="opening" i], a[href*="/job"], a[href*="/jobs/"], a[href*="/careers/"], a[href*="/position"], a[href*="/opening"], a[href*="/role"], a[href*="greenhouse.io"], a[href*="lever.co"], a[href*="ashbyhq.com"], a[href*="myworkdayjobs.com"]',
      ),
    ];

    const jobs = [];
    const seen = new Set();

    for (const element of candidates) {
      const link = linkFor(element);
      if (!link) continue;

      const title = titleFor(element, link);
      const url = normalize(link.getAttribute("href"));
      if (!title || !url || !isJobUrl(url, title) || seen.has(url)) continue;

      seen.add(url);
      jobs.push({
        title,
        url,
        location: locationFor(element, title),
        department: departmentFor(element, title),
      });
    }

    return {
      jobs,
      selectorsUsed: ["generic Playwright job link extraction"],
    };
  }, { genericTitleSource: GENERIC_TITLE_PATTERN.source });

  return {
    ...extracted,
    jobs: extracted.jobs
      .map((job) => makeJob(company, { ...job, baseUrl: page.url() }, "playwright_pagination"))
      .filter(Boolean),
  };
}

async function clickLoadMoreOrNext(page) {
  const locators = [
    page.getByRole("button", { name: /load more|show more|view more|more jobs/i }),
    page.getByRole("link", { name: /load more|show more|view more|more jobs/i }),
    page.locator('button:has-text("Load More"), button:has-text("Show More"), button:has-text("View More")'),
    page.getByRole("button", { name: /^next$/i }),
    page.getByRole("link", { name: /^next$/i }),
    page.locator('a[rel="next"], button[aria-label*="next" i], a[aria-label*="next" i]'),
  ];

  for (const locator of locators) {
    const count = await locator.count().catch(() => 0);
    if (!count) continue;
    const control = locator.first();
    if (!(await control.isVisible().catch(() => false))) continue;
    if (await control.isDisabled().catch(() => false)) continue;

    try {
      await control.click({ timeout: 10000 });
      await page.waitForTimeout(PLAYWRIGHT_SETTLE_MS);
      return true;
    } catch {
      continue;
    }
  }

  return false;
}

function paginatedUrl(baseUrl, param, pageIndex, step) {
  const url = new URL(baseUrl);
  if (param === "page") url.searchParams.set("page", String(pageIndex));
  if (param === "skip") url.searchParams.set("skip", String((pageIndex - 1) * step));
  if (param === "start") url.searchParams.set("start", String((pageIndex - 1) * step));
  if (param === "offset") url.searchParams.set("offset", String((pageIndex - 1) * step));
  if (param === "from") url.searchParams.set("from", String((pageIndex - 1) * step));
  return url.toString();
}

function browserStopAfter(target) {
  if (!target?.expected) return Number.POSITIVE_INFINITY;
  return Math.max(300, target.expected * 2);
}

async function scrapeWithPlaywright(browser, company, startUrl, target = null) {
  const page = await browser.newPage({
    userAgent: USER_AGENT,
    viewport: { width: 1440, height: 1200 },
    extraHTTPHeaders: {
      accept: "text/html,application/xhtml+xml,application/xml;q=0.9,application/json;q=0.8,*/*;q=0.7",
      "accept-language": "en-US,en;q=0.9",
    },
  });
  const jobsByUrl = new Map();
  const pageReports = [];
  const errors = [];
  let activeUrl = PLAYWRIGHT_URL_OVERRIDES[company.id] || startUrl;
  let firstPageJobCount = 10;
  const stopAfter = browserStopAfter(target);

  function reachedStopAfter() {
    return jobsByUrl.size >= stopAfter;
  }

  async function absorb(pageUrl, method) {
    const extracted = await extractJobsFromPage(page, company);
    let newJobCount = 0;
    for (const job of extracted.jobs) {
      const key = canonicalUrl(job.url);
      if (!key || jobsByUrl.has(key)) continue;
      jobsByUrl.set(key, job);
      newJobCount += 1;
    }

    if (pageReports.length === 0 && extracted.jobs.length > 0) {
      firstPageJobCount = Math.max(10, extracted.jobs.length);
    }

    pageReports.push(pageReport(pageUrl, page.url(), method, extracted.jobs, newJobCount, extracted.selectorsUsed));
    return newJobCount;
  }

  try {
    await page.goto(activeUrl, { waitUntil: "domcontentloaded", timeout: PLAYWRIGHT_NAVIGATION_TIMEOUT_MS });
    await page.waitForLoadState("networkidle", { timeout: 15000 }).catch(() => {});
    await page.waitForTimeout(PLAYWRIGHT_SETTLE_MS);
    activeUrl = page.url();
    await absorb(activeUrl, "playwright_initial");

    for (let emptyClicks = 0, clicks = 0; !reachedStopAfter() && emptyClicks < STABLE_EMPTY_PAGES && clicks < 100; clicks += 1) {
      const clicked = await clickLoadMoreOrNext(page);
      if (!clicked) break;
      const newJobCount = await absorb(page.url(), "playwright_click_pagination");
      emptyClicks = newJobCount === 0 ? emptyClicks + 1 : 0;
    }

    const baseUrl = activeUrl;
    const step = Math.max(10, firstPageJobCount);
    paginationPatterns:
    for (const param of ["page", "skip", "start", "offset", "from"]) {
      let emptyPages = 0;
      for (let pageIndex = 2; emptyPages < STABLE_EMPTY_PAGES && pageIndex < 150; pageIndex += 1) {
        if (reachedStopAfter()) break paginationPatterns;
        const nextUrl = paginatedUrl(baseUrl, param, pageIndex, step);
        try {
          await page.goto(nextUrl, { waitUntil: "domcontentloaded", timeout: PLAYWRIGHT_NAVIGATION_TIMEOUT_MS });
          await page.waitForLoadState("networkidle", { timeout: 3000 }).catch(() => {});
          await page.waitForTimeout(PLAYWRIGHT_SETTLE_MS);
          const newJobCount = await absorb(nextUrl, `playwright_url_${param}`);
          emptyPages = newJobCount === 0 ? emptyPages + 1 : 0;
        } catch (error) {
          errors.push(`${nextUrl}: ${error?.message || "navigation failed"}`);
          emptyPages += 1;
        }
      }
    }

    for (let stableScrolls = 0, scrolls = 0; !reachedStopAfter() && stableScrolls < STABLE_EMPTY_PAGES && scrolls < 100; scrolls += 1) {
      await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
      await page.waitForTimeout(PLAYWRIGHT_SETTLE_MS);
      const newJobCount = await absorb(page.url(), "playwright_infinite_scroll");
      stableScrolls = newJobCount === 0 ? stableScrolls + 1 : 0;
    }
  } catch (error) {
    errors.push(`${activeUrl}: ${error?.message || "Playwright scrape failed"}`);
  } finally {
    await page.close();
  }

  const jobs = dedupeByUrl([...jobsByUrl.values()]);
  return {
    jobs,
    method: "Playwright pagination",
    careersUrl: activeUrl,
    errors: jobs.length > 0 ? errors : [...errors, "Playwright found no jobs"],
    pageReports,
  };
}

function existingCountsByCompany(jobs) {
  const counts = new Map();
  for (const job of jobs) {
    if (!job?.companyId) continue;
    counts.set(job.companyId, (counts.get(job.companyId) || 0) + 1);
  }
  return counts;
}

function mergeAppendOnly(existingJobs, results) {
  const seenUrls = new Set(existingJobs.map((job) => canonicalUrl(job?.url)).filter(Boolean));
  const added = [];

  for (const result of results) {
    result.added = 0;
    for (const job of result.jobs) {
      const key = canonicalUrl(job.url);
      if (!key || seenUrls.has(key)) continue;
      seenUrls.add(key);
      added.push(job);
      result.added += 1;
    }
  }

  return { merged: [...existingJobs, ...added], added };
}

function updateCompanies(companies, resultsById) {
  return companies.map((company) => {
    const result = resultsById.get(company.id);
    if (!result?.succeeded || !result.careersUrl) return company;

    const normalizedCurrent = normalizeUrl(company.careersUrl, company.careersUrl);
    const normalizedBetter = normalizeUrl(result.careersUrl, result.careersUrl);
    if (!normalizedBetter || normalizedCurrent === normalizedBetter) return company;

    return {
      ...company,
      careersUrl: normalizedBetter,
    };
  });
}

async function appendScrapeReport(report) {
  const existing = await readJsonIfExists(SCRAPE_REPORT_PATH, []);
  const reports = Array.isArray(existing) ? [...existing, report] : existing ? [existing, report] : [report];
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

function logCompanyResult(result) {
  const mark = result.succeeded ? "✓" : "✗";
  const added = result.added ?? 0;
  const method = result.method || "no method";
  console.log(`${mark} ${result.name} — ${result.newCount} jobs (was ${result.previousCount}, added ${added}) — ${method}`);
}

async function scrapeCompany(browserRef, company, target, previousCount) {
  console.log(`→ ${company.name}`);
  let scrapeResult = await scrapeKnownSurfaces(company, target);

  if (shouldTryPlaywrightFallback(company, scrapeResult, target)) {
    if (!browserRef.browser) {
      browserRef.browser = await chromium.launch({ headless: true });
    }
    const playwrightResult = await scrapeWithPlaywright(browserRef.browser, company, target.careersUrl, target);
    scrapeResult = combineResults(scrapeResult, playwrightResult);
  }

  const jobs = dedupeByUrl(scrapeResult?.jobs || []);
  const result = {
    id: company.id,
    name: company.name,
    issue: target.issue,
    expected: target.expected,
    requestedUrl: target.careersUrl,
    careersUrl: scrapeResult?.careersUrl || target.careersUrl,
    previousCount,
    newCount: jobs.length,
    added: 0,
    method: scrapeResult?.method || "none",
    succeeded: jobs.length > 0,
    improved: false,
    errors: scrapeResult?.errors || ["no jobs found"],
    attempts: scrapeResult?.attempts || [],
    pageReports: scrapeResult?.pageReports || [],
    jobs,
  };

  return result;
}

function targetCompanies(companies) {
  const companiesById = new Map(companies.map((company) => [company.id, company]));
  return Object.entries(UNDERCOUNT_TARGETS)
    .filter(([id]) => COMPANY_IDS_FILTER.size === 0 || COMPANY_IDS_FILTER.has(id))
    .map(([id, target]) => {
      const company = companiesById.get(id) || { id, name: id };
      return {
        ...company,
        targetCareersUrl: target.careersUrl,
        target,
      };
    });
}

async function main() {
  const companies = JSON.parse(await readFile(COMPANIES_PATH, "utf8"));
  const existingJobs = await readJsonIfExists(JOBS_PATH, []);
  const existingJobsArray = Array.isArray(existingJobs) ? existingJobs : [];
  const previousCounts = existingCountsByCompany(existingJobsArray);
  const targets = targetCompanies(companies);
  const browserRef = { browser: null };
  const results = [];

  console.log(`Processing ${targets.length} undercount targets`);
  if (DRY_RUN) console.log("Dry run: no files will be written");

  try {
    for (const company of targets) {
      const result = await scrapeCompany(browserRef, company, company.target, previousCounts.get(company.id) || 0);
      results.push(result);
    }
  } finally {
    if (browserRef.browser) await browserRef.browser.close();
  }

  const { merged: allJobs, added } = mergeAppendOnly(existingJobsArray, results);
  for (const result of results) {
    result.improved = result.added > 0;
    logCompanyResult(result);
  }

  const successful = results.filter((result) => result.succeeded);
  const failed = results.filter((result) => !result.succeeded);
  const improved = results.filter((result) => result.improved);
  const unchanged = results.filter((result) => result.succeeded && !result.improved);
  const resultsById = new Map(results.map((result) => [result.id, result]));
  const updatedCompanies = updateCompanies(companies, resultsById);

  const runReport = {
    generatedAt: FETCHED_AT,
    source: SOURCE,
    type: "undercount_repair",
    summary: {
      targetCompanies: results.length,
      companiesSucceeded: successful.length,
      companiesFailed: failed.length,
      companiesImproved: improved.length,
      companiesUnchanged: unchanged.length,
      totalJobsFetched: results.reduce((sum, result) => sum + result.newCount, 0),
      totalNewJobsAdded: added.length,
      totalJobsInFile: allJobs.length,
    },
    companies: results.map(reportCompany),
  };

  if (!DRY_RUN) {
    await writeFile(JOBS_PATH, `${JSON.stringify(allJobs, null, 2)}\n`);
    await writeFile(COMPANIES_PATH, `${JSON.stringify(updatedCompanies, null, 2)}\n`);
    await appendScrapeReport(runReport);
  }

  console.log("");
  console.log("Summary");
  console.log(`Total new jobs added: ${added.length}`);
  console.log(`Companies improved: ${improved.length}`);
  console.log(`Companies unchanged: ${unchanged.length}`);
  console.log(`Companies failed: ${failed.length}`);
  console.log(`Total jobs in file: ${allJobs.length}`);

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
