import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { chromium } from "playwright";

const COMPANIES_PATH = new URL("../data/companies.json", import.meta.url);
const JOBS_PATH = new URL("../data/jobs.json", import.meta.url);
const SCRAPE_REPORT_PATH = new URL("../data/scrape-report.json", import.meta.url);

const FETCHED_AT = new Date().toISOString();
const SOURCE = "custom";
const REPORT_TYPE = "hard_targeted";
const REQUEST_TIMEOUT_MS = 18000;
const NAVIGATION_TIMEOUT_MS = 45000;
const NETWORK_IDLE_TIMEOUT_MS = 15000;
const PAGE_SETTLE_MS = 5000;
const TESLA_PRE_INTERACTION_WAIT_MS = 8000;
const COMPANY_DELAY_MS = 750;
const WORKDAY_PAGE_SIZE = 20;
const ORACLE_PAGE_SIZE = 25;
const MAX_API_PAGES = 80;
const MAX_PLAYWRIGHT_PAGES = 8;
const MAX_JOBS_PER_COMPANY = 4000;
const USER_AGENT = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";
const EXTRA_HTTP_HEADERS = {
  Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
  "Accept-Language": "en-US,en;q=0.9",
  "Accept-Encoding": "gzip, deflate, br",
  "Cache-Control": "no-cache",
  Pragma: "no-cache",
};

const TARGET_COMPANIES = [
  "bloomberg",
  "oracle",
  "american-airlines",
  "tesla",
];
const TARGET_COMPANY_IDS = new Set(TARGET_COMPANIES);

const GREENHOUSE_APIS = {
  bloomberg: [
    { slug: "bloomberg", url: "https://boards-api.greenhouse.io/v1/boards/bloomberg/jobs?content=true" },
    { slug: "bloomberglp", url: "https://boards-api.greenhouse.io/v1/boards/bloomberglp/jobs?content=true" },
    { slug: "bloombergengineering", url: "https://boards-api.greenhouse.io/v1/boards/bloombergengineering/jobs?content=true" },
  ],
  tesla: [
    { slug: "tesla", url: "https://boards-api.greenhouse.io/v1/boards/tesla/jobs?content=true" },
    { slug: "teslamotors", url: "https://boards-api.greenhouse.io/v1/boards/teslamotors/jobs?content=true" },
    { slug: "teslainc", url: "https://boards-api.greenhouse.io/v1/boards/teslainc/jobs?content=true" },
  ],
};

const AA_WORKDAY_VARIANTS = [
  { tenant: "aa", site: "AA_Jobs", wd: "wd1" },
  { tenant: "aa", site: "AA_Careers", wd: "wd1" },
  { tenant: "aa", site: "americanairlines", wd: "wd1" },
  { tenant: "americanairlines", site: "AA_Jobs", wd: "wd1" },
  { tenant: "americanairlines", site: "AmericanAirlinesCareers", wd: "wd5" },
  { tenant: "aa", site: "AA_Jobs", wd: "wd3" },
  { tenant: "aa", site: "AA_Jobs", wd: "wd5" },
];

const PLAYWRIGHT_TARGETS = {
  bloomberg: {
    urls: ["https://careers.bloomberg.com/job/search", "https://bloomberg.avature.net/careers/SearchJobs/?jobOffset=0&jobRecordsPerPage=12"],
    selectors: [
      "[data-job-id]",
      ".job-listing",
      ".careers-job",
      'article:has(a[href*="/job/"])',
    ],
    apiUrlPattern: /\/api\/jobs|\/search/i,
    pagination: [
      { param: "page", start: 2, step: 1 },
      { param: "start", start: 25, step: 25 },
    ],
    waitForReact: true,
  },
  oracle: {
    urls: ["https://careers.oracle.com/en/sites/jobsearch/jobs", "https://careers.oracle.com/jobs/"],
    selectors: [
      "[data-ph-id]",
      ".job-list-item",
      ".req-listing",
      'li:has(a[href*="/jobs/"])',
    ],
    apiUrlPattern: /job|requisition|recruiting|\/search|\/api/i,
    pagination: [
      { param: "skip", start: 25, step: 25 },
      { param: "start", start: 25, step: 25 },
    ],
  },
  "american-airlines": {
    urls: ["https://jobs.aa.com/search-jobs", "https://jobs.aa.com/search/?q=&locationsearch=", "https://careers.aa.com/"],
    selectors: [
      ".job-list-item",
      "[data-job-id]",
      "article.job",
      'li:has(a[href*="/job/"])',
    ],
    apiUrlPattern: /job|\/search/i,
    pagination: [
      { param: "page", start: 2, step: 1 },
    ],
    scroll: true,
    loadMore: true,
  },
  tesla: {
    urls: ["https://www.tesla.com/careers/search"],
    selectors: [
      "[data-job-id]",
      ".job-card",
      ".careers-job-item",
      'a[href*="/careers/search/"]',
    ],
    apiUrlPattern: /\/api\/v2\/job-listings|job-listing|careers\/search|\/api/i,
    pagination: [
      { param: "page", start: 2, step: 1 },
    ],
    scroll: true,
    teslaBotWait: true,
  },
};

const ROLE_TEXT_PATTERN = /\b(account|administrator|advisor|agent|analyst|architect|associate|attendant|backend|business|cashier|client|cloud|consultant|counsel|crew|customer|data|designer|developer|director|engineer|executive|finance|flight|frontend|full[- ]stack|growth|intern|lead|legal|machine learning|manager|marketing|member|mechanic|operations|pilot|principal|product|program|project|qa|quality|recruit|representative|research|sales|scientist|security|senior|software|specialist|staff|store|strategy|success|support|systems|technical|technician)\b/i;
const GENERIC_TITLE_PATTERN = /^(about|all jobs|all open positions|apply|apply now|back to jobs|benefits|career|careers|create alert|departments?|explore jobs|find your role|job|jobs|learn more|life at\b|locations?|login|open positions|open roles|privacy|read more|search|search jobs|see jobs|see open jobs|see open roles|show less|show more|skip to content|teams?|view all jobs|view all openings|view all roles|view jobs)$/i;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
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

function slugify(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
}

function hashValue(value) {
  return createHash("sha1").update(String(value || "")).digest("hex").slice(0, 10);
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

function timestampToIso(value) {
  if (!value) return null;

  if (typeof value === "number") {
    const date = new Date(value > 100000000000 ? value : value * 1000);
    return Number.isNaN(date.getTime()) ? null : date.toISOString();
  }

  const date = new Date(String(value));
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function isLikelyJobTitle(value) {
  const text = cleanText(value);
  if (!text || text.length < 3 || text.length > 180 || GENERIC_TITLE_PATTERN.test(text)) return false;
  if (/\b(pre-employment screening|equal employment opportunity|pay transparency|privacy policy|terms of use|need help|contact us)\b/i.test(text)) return false;
  if (ROLE_TEXT_PATTERN.test(text)) return true;
  return text.split(/\s+/).length >= 2 && !/\b(benefits|culture|privacy|talent community|terms of use)\b/i.test(text);
}

function makeJob(company, fields) {
  const title = decodeHtml(fields.title);
  const url = normalizeUrl(fields.url, fields.baseUrl || fields.url);
  if (!title || !url || !isLikelyJobTitle(title)) return null;

  const location = cleanText(fields.location) || null;
  const department = cleanText(fields.department) || null;
  const remoteText = `${title} ${location || ""} ${department || ""} ${fields.remoteText || ""}`;

  return {
    id: `${company.id}-${slugify(title)}-${hashValue(url)}`,
    companyId: company.id,
    title,
    url,
    location,
    department,
    remote: Boolean(fields.remote) || /\b(remote|work from home|wfh)\b/i.test(remoteText),
    postedAt: timestampToIso(fields.postedAt),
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

function formatNumber(value) {
  return new Intl.NumberFormat("en-US").format(value);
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
    const timeout = setTimeout(() => controller.abort(), options.timeoutMs || REQUEST_TIMEOUT_MS);

    try {
      const response = await fetch(url, {
        redirect: "follow",
        ...options,
        signal: controller.signal,
        headers: {
          "User-Agent": USER_AGENT,
          Accept: "application/json,text/html,application/xhtml+xml,*/*",
          "Accept-Language": "en-US,en;q=0.9",
          ...(options.headers || {}),
        },
      });

      const retryable = response.status === 429 || response.status >= 500;
      if (retryable && attempt === 0) {
        clearTimeout(timeout);
        await response.body?.cancel?.();
        await sleep(1500);
        continue;
      }

      const text = await response.text();
      clearTimeout(timeout);

      return {
        ok: response.ok,
        status: response.status,
        finalUrl: response.url,
        text,
        headers: response.headers,
        attempts: attempt + 1,
      };
    } catch (error) {
      clearTimeout(timeout);
      if (attempt === 0) {
        await sleep(1500);
        continue;
      }

      return {
        ok: false,
        status: null,
        finalUrl: url,
        text: "",
        headers: null,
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
    headers: null,
    attempts: 2,
    error: "fetch failed",
  };
}

async function fetchJson(url, options = {}) {
  const response = await fetchText(url, options);
  if (!response.ok) return { ...response, json: null };

  try {
    return { ...response, json: JSON.parse(response.text) };
  } catch {
    return { ...response, json: null, error: "invalid JSON response" };
  }
}

function locationFromGreenhouse(job) {
  const locations = [];
  if (job?.location?.name) locations.push(job.location.name);
  if (Array.isArray(job?.offices)) {
    for (const office of job.offices) {
      if (office?.name && !locations.includes(office.name)) locations.push(office.name);
    }
  }
  return locations.join(" | ") || null;
}

function greenhouseJobs(company, json) {
  if (!Array.isArray(json?.jobs)) return null;

  return json.jobs
    .map((job) => makeJob(company, {
      title: job.title,
      url: job.absolute_url || job.url,
      location: locationFromGreenhouse(job),
      department: Array.isArray(job.departments)
        ? job.departments.map((department) => department?.name).filter(Boolean).join(" | ")
        : null,
      postedAt: job.updated_at,
    }))
    .filter(Boolean);
}

function workdayCareersUrl(candidate) {
  return `https://${candidate.tenant}.${candidate.wd}.myworkdayjobs.com/en-US/${candidate.site}`;
}

function workdayApiUrl(candidate) {
  return `https://${candidate.tenant}.${candidate.wd}.myworkdayjobs.com/wday/cxs/${candidate.tenant}/${candidate.site}/jobs`;
}

function workdayJobUrl(candidate, externalPath) {
  const path = String(externalPath || "").startsWith("/")
    ? String(externalPath)
    : `/${externalPath || ""}`;
  return normalizeUrl(`${workdayCareersUrl(candidate)}${path}`);
}

function workdayHeaders(candidate) {
  return {
    "Content-Type": "application/json",
    Accept: "application/json",
    "User-Agent": USER_AGENT,
    Referer: workdayCareersUrl(candidate),
  };
}

async function fetchWorkdayPage(candidate, offset) {
  const endpoint = workdayApiUrl(candidate);
  return fetchJson(endpoint, {
    method: "POST",
    headers: workdayHeaders(candidate),
    body: JSON.stringify({
      appliedFacets: {},
      limit: WORKDAY_PAGE_SIZE,
      offset,
      searchText: "",
    }),
  });
}

function workdayJobs(company, candidate, postings) {
  return postings
    .map((posting) => makeJob(company, {
      title: posting.title,
      url: workdayJobUrl(candidate, posting.externalPath),
      location: Array.isArray(posting.locationsText) ? posting.locationsText.join(" | ") : posting.locationsText,
      postedAt: posting.postedOn || posting.startDate,
    }))
    .filter(Boolean);
}

function stripTags(value) {
  return decodeHtml(String(value || "").replace(/<[^>]+>/g, " "));
}

function parseBloombergAvatureJobs(company, html, baseUrl) {
  const jobs = [];
  const articlePattern = /<article\b[^>]*class=["'][^"']*article--result[^"']*["'][^>]*>([\s\S]*?)<\/article>/gi;

  for (const match of html.matchAll(articlePattern)) {
    const article = match[1];
    const linkMatch = article.match(/<a\b[^>]*class=["'][^"']*\blink\b[^"']*["'][^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/i)
      || article.match(/<a\b[^>]*href=["']([^"']*\/careers\/JobDetail\/[^"']+)["'][^>]*>([\s\S]*?)<\/a>/i);
    if (!linkMatch) continue;

    const locationMatch = article.match(/<span\b[^>]*class=["'][^"']*list-item-location[^"']*["'][^>]*>([\s\S]*?)<\/span>/i);
    const job = makeJob(company, {
      title: stripTags(linkMatch[2]),
      url: linkMatch[1],
      location: stripTags(locationMatch?.[1]) || null,
      department: null,
      baseUrl,
    });

    if (job) jobs.push(job);
  }

  return dedupeByUrl(jobs);
}

async function tryBloombergAvature(company) {
  const jobs = [];
  const pageReports = [];
  const capturedApiUrls = [];
  const pageSize = 12;
  let total = null;

  for (let offset = 0; offset < MAX_API_PAGES * pageSize; offset += pageSize) {
    const url = `https://bloomberg.avature.net/careers/SearchJobs/?jobOffset=${offset}&jobRecordsPerPage=${pageSize}`;
    const response = await fetchText(url, { headers: { Accept: "text/html,application/xhtml+xml" } });
    capturedApiUrls.push(url);

    if (!response.ok) {
      pageReports.push({
        pageUrl: url,
        finalUrl: response.finalUrl,
        paginationMethod: "avature_static",
        jobCount: 0,
        newJobCount: 0,
        error: response.error || `HTTP ${response.status}`,
      });
      break;
    }

    if (total === null) {
      const totalMatch = response.text.match(/aria-label=["']([\d,]+)\s+results["']/i)
        || response.text.match(/>\s*([\d,]+)\s+results\s*</i);
      total = totalMatch ? Number.parseInt(totalMatch[1].replace(/,/g, ""), 10) : null;
    }

    const pageJobs = parseBloombergAvatureJobs(company, response.text, response.finalUrl);
    const before = jobs.length;
    jobs.push(...pageJobs);
    const deduped = dedupeByUrl(jobs);
    jobs.length = 0;
    jobs.push(...deduped);

    pageReports.push({
      pageUrl: url,
      finalUrl: response.finalUrl,
      paginationMethod: "avature_static",
      jobCount: pageJobs.length,
      newJobCount: jobs.length - before,
      total,
    });

    if (pageJobs.length === 0) break;
    if (total !== null && offset + pageSize >= total) break;
  }

  if (jobs.length === 0) {
    return {
      succeeded: false,
      strategy: "avature_static",
      jobs: [],
      errors: ["no Bloomberg Avature jobs found"],
      pageReports,
      capturedApiUrls,
    };
  }

  return {
    succeeded: true,
    strategy: "avature_static",
    method: "avature_static",
    ats: "custom",
    atsSlug: null,
    careersUrl: "https://bloomberg.avature.net/careers/SearchJobs/",
    endpoint: "https://bloomberg.avature.net/careers/SearchJobs/",
    jobs,
    errors: [],
    pageReports,
    capturedApiUrls,
  };
}

function directUrlFromObject(value, baseUrl) {
  const candidates = [
    value.url,
    value.absolute_url,
    value.absoluteUrl,
    value.jobUrl,
    value.job_url,
    value.externalUrl,
    value.external_url,
    value.externalLink,
    value.ExternalApplyFlowUrl,
    value.CandidateApplyUrl,
    value.applyUrl,
    value.apply_url,
    value.careerSiteUrl,
    value.link,
    value.href,
  ];

  for (const candidate of candidates) {
    const url = normalizeUrl(candidate, baseUrl);
    if (url) return url;
  }

  return null;
}

function titleFromObject(value) {
  return cleanText(
    value.title
      || value.Title
      || value.jobTitle
      || value.job_title
      || value.name
      || value.Name
      || value.requisitionTitle
      || value.RequisitionTitle
      || value.RequisitionDisplayName
      || value.RequisitionName
      || value.positionTitle
      || value.PositionTitle,
  );
}

function locationFromObject(value) {
  const direct = value.location
    || value.Location
    || value.locationsText
    || value.primaryLocation
    || value.PrimaryLocation
    || value.PrimaryLocationName
    || value.locationName
    || value.jobLocation
    || value.city
    || value.City;

  if (Array.isArray(direct)) return direct.map((item) => cleanText(item?.name || item)).filter(Boolean).join(" | ");
  if (direct && typeof direct === "object") {
    return cleanText(direct.name || direct.Name || direct.displayName || direct.DisplayName);
  }

  const pieces = [
    value.city || value.City,
    value.state || value.State || value.region || value.Region,
    value.country || value.Country,
  ].map(cleanText).filter(Boolean);

  return cleanText(direct) || pieces.join(", ") || null;
}

function departmentFromObject(value) {
  const direct = value.department
    || value.Department
    || value.departmentName
    || value.businessUnit
    || value.BusinessUnit
    || value.organization
    || value.Organization
    || value.team
    || value.Team
    || value.category
    || value.Category
    || value.jobFamily
    || value.JobFamily;

  if (Array.isArray(direct)) return direct.map((item) => cleanText(item?.name || item)).filter(Boolean).join(" | ");
  if (direct && typeof direct === "object") return cleanText(direct.name || direct.Name || direct.displayName || direct.DisplayName);
  return cleanText(direct) || null;
}

function idFromObject(value) {
  return cleanText(
    value.id
      || value.Id
      || value.ID
      || value.jobId
      || value.jobID
      || value.JobId
      || value.JobID
      || value.requisitionId
      || value.RequisitionId
      || value.requisitionNumber
      || value.RequisitionNumber
      || value.reqId
      || value.ReqId,
  );
}

function oracleJobUrl(value) {
  const direct = directUrlFromObject(value, "https://careers.oracle.com/jobs/");
  if (direct) return direct;

  const reqId = idFromObject(value);
  if (!reqId) return null;

  return `https://careers.oracle.com/en/sites/jobsearch/job/${encodeURIComponent(reqId)}`;
}

function americanAirlinesJobUrl(value) {
  const direct = directUrlFromObject(value, "https://jobs.aa.com/");
  if (direct) return direct;

  const reqId = idFromObject(value);
  if (!reqId) return null;

  return `https://jobs.aa.com/job/${encodeURIComponent(reqId)}`;
}

function teslaJobUrl(value) {
  const direct = directUrlFromObject(value, "https://www.tesla.com/careers/search/");
  if (direct) return direct;

  const reqId = idFromObject(value);
  if (!reqId) return null;

  const titleSlug = slugify(titleFromObject(value));
  const suffix = titleSlug ? `${titleSlug}-${reqId}` : reqId;
  return `https://www.tesla.com/careers/search/job/${suffix}`;
}

function genericJobUrl(company, value, baseUrl) {
  if (company.id === "oracle") return oracleJobUrl(value) || directUrlFromObject(value, baseUrl);
  if (company.id === "american-airlines") return americanAirlinesJobUrl(value) || directUrlFromObject(value, baseUrl);
  if (company.id === "tesla") return teslaJobUrl(value) || directUrlFromObject(value, baseUrl);
  return directUrlFromObject(value, baseUrl);
}

function objectLooksLikeJob(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const title = titleFromObject(value);
  if (!title || !isLikelyJobTitle(title)) return false;

  const keys = Object.keys(value).join(" ").toLowerCase();
  if (/(job|requisition|req|position|posting|career|opening|role)/i.test(keys)) return true;
  if (idFromObject(value) || directUrlFromObject(value, "https://example.com/")) return true;
  return false;
}

function nestedValues(value, maxDepth = 2) {
  const results = [];
  const seen = new Set();

  function visit(node, depth) {
    if (!node || depth > maxDepth || typeof node !== "object" || seen.has(node)) return;
    seen.add(node);

    if (Array.isArray(node)) {
      for (const item of node) visit(item, depth + 1);
      return;
    }

    results.push(node);
    for (const child of Object.values(node)) visit(child, depth + 1);
  }

  visit(value, 0);
  return results;
}

function extractJobsFromArray(company, items, baseUrl) {
  const jobs = [];

  for (const item of items) {
    if (!item || typeof item !== "object") continue;

    const candidates = objectLooksLikeJob(item)
      ? [item]
      : nestedValues(item).filter(objectLooksLikeJob);

    for (const candidate of candidates) {
      const title = titleFromObject(candidate);
      const url = genericJobUrl(company, candidate, baseUrl);
      const job = makeJob(company, {
        title,
        url,
        location: locationFromObject(candidate),
        department: departmentFromObject(candidate),
        postedAt: candidate.postedAt || candidate.posted_at || candidate.PostedDate || candidate.postedDate || candidate.createdAt || candidate.updatedAt,
        remote: candidate.remote || candidate.isRemote,
        remoteText: candidate.workplaceType || candidate.WorkplaceType || candidate.jobType || candidate.JobType,
        baseUrl,
      });

      if (job) jobs.push(job);
    }
  }

  return dedupeByUrl(jobs);
}

function findJobArrays(json, path = "$", depth = 0, seen = new Set()) {
  if (!json || depth > 8 || typeof json !== "object" || seen.has(json)) return [];
  seen.add(json);

  const arrays = [];

  if (Array.isArray(json)) {
    const objects = json.filter((item) => item && typeof item === "object" && !Array.isArray(item));
    const jobs = objects.filter(objectLooksLikeJob);
    if (objects.length > 0 && (jobs.length >= 2 || (jobs.length === objects.length && jobs.length > 0))) {
      arrays.push({ path, items: json, jobishCount: jobs.length });
    }

    for (let index = 0; index < Math.min(json.length, 50); index += 1) {
      arrays.push(...findJobArrays(json[index], `${path}[${index}]`, depth + 1, seen));
    }
    return arrays;
  }

  for (const [key, value] of Object.entries(json)) {
    if (!value || typeof value !== "object") continue;
    const childPath = `${path}.${key}`;
    if (Array.isArray(value)) {
      const keySuggestsJobs = /(job|jobs|posting|postings|requisition|requisitions|items|results|list|openings|positions|roles)/i.test(key);
      const objects = value.filter((item) => item && typeof item === "object" && !Array.isArray(item));
      const jobs = objects.filter(objectLooksLikeJob);
      if (objects.length > 0 && (jobs.length >= 2 || (keySuggestsJobs && jobs.length > 0))) {
        arrays.push({ path: childPath, items: value, jobishCount: jobs.length });
      }
    }
    arrays.push(...findJobArrays(value, childPath, depth + 1, seen));
  }

  return arrays;
}

function extractJobsFromJson(company, json, baseUrl) {
  const greenhouse = greenhouseJobs(company, json);
  if (greenhouse && greenhouse.length > 0) {
    return {
      jobs: dedupeByUrl(greenhouse),
      jsonPath: "$.jobs",
      candidateArrays: [{ path: "$.jobs", count: json.jobs.length, extracted: greenhouse.length }],
    };
  }

  const arrays = findJobArrays(json);
  const candidateArrays = arrays
    .map((candidate) => {
      const jobs = extractJobsFromArray(company, candidate.items, baseUrl);
      return {
        path: candidate.path,
        count: candidate.items.length,
        jobishCount: candidate.jobishCount,
        extracted: jobs.length,
        jobs,
      };
    })
    .filter((candidate) => candidate.extracted > 0)
    .sort((a, b) => b.extracted - a.extracted);

  const jobs = dedupeByUrl(candidateArrays.flatMap((candidate) => candidate.jobs));

  return {
    jobs,
    jsonPath: candidateArrays[0]?.path || null,
    candidateArrays: candidateArrays.map(({ jobs: _jobs, ...candidate }) => candidate).slice(0, 8),
  };
}

async function tryGreenhouse(company) {
  const attempts = [];

  for (const candidate of GREENHOUSE_APIS[company.id] || []) {
    const response = await fetchJson(candidate.url, {
      headers: { Accept: "application/json" },
    });
    const jobs = response.ok ? greenhouseJobs(company, response.json) : null;

    attempts.push({
      strategy: "greenhouse",
      slug: candidate.slug,
      endpoint: candidate.url,
      httpStatus: response.status,
      finalUrl: response.finalUrl,
      succeeded: Array.isArray(jobs) && jobs.length > 0,
      jobCount: Array.isArray(jobs) ? jobs.length : 0,
      error: response.error || (response.ok ? null : `HTTP ${response.status}`),
    });

    if (Array.isArray(jobs) && jobs.length > 0) {
      return {
        succeeded: true,
        strategy: "greenhouse",
        method: "greenhouse",
        ats: "greenhouse",
        atsSlug: candidate.slug,
        careersUrl: `https://job-boards.greenhouse.io/${candidate.slug}`,
        endpoint: candidate.url,
        jobs: dedupeByUrl(jobs),
        errors: [],
        apiAttempts: attempts,
        capturedApiUrls: [candidate.url],
      };
    }
  }

  return {
    succeeded: false,
    strategy: "greenhouse",
    jobs: [],
    errors: attempts.map((attempt) => `${attempt.endpoint}: ${attempt.error || `0 jobs (HTTP ${attempt.httpStatus})`}`),
    apiAttempts: attempts,
    capturedApiUrls: attempts.map((attempt) => attempt.endpoint),
  };
}

async function tryAmericanAirlinesWorkday(company) {
  const attempts = [];

  for (const candidate of AA_WORKDAY_VARIANTS) {
    const jobs = [];
    const pageReports = [];
    let failed = false;

    for (let offset = 0; offset < MAX_API_PAGES * WORKDAY_PAGE_SIZE; offset += WORKDAY_PAGE_SIZE) {
      const response = await fetchWorkdayPage(candidate, offset);
      const postings = Array.isArray(response.json?.jobPostings) ? response.json.jobPostings : [];

      pageReports.push({
        endpoint: workdayApiUrl(candidate),
        careersUrl: workdayCareersUrl(candidate),
        offset,
        httpStatus: response.status,
        finalUrl: response.finalUrl,
        jobPostingCount: postings.length,
        error: response.error || (response.ok ? null : `HTTP ${response.status}`),
      });

      if (!response.ok) {
        failed = true;
        break;
      }

      if (postings.length === 0) break;
      jobs.push(...workdayJobs(company, candidate, postings));

      const total = Number(response.json?.total);
      if (Number.isFinite(total) && offset + WORKDAY_PAGE_SIZE >= total) break;
      if (postings.length < WORKDAY_PAGE_SIZE) break;
    }

    const dedupedJobs = dedupeByUrl(jobs);
    const firstPage = pageReports[0] || {};
    attempts.push({
      strategy: "workday",
      tenant: candidate.tenant,
      site: candidate.site,
      wd: candidate.wd,
      endpoint: workdayApiUrl(candidate),
      careersUrl: workdayCareersUrl(candidate),
      httpStatus: firstPage.httpStatus ?? null,
      succeeded: dedupedJobs.length > 0,
      jobCount: dedupedJobs.length,
      pagesFetched: pageReports.length,
      error: failed ? firstPage.error || "Workday request failed" : dedupedJobs.length > 0 ? null : "0 jobs",
    });

    if (dedupedJobs.length > 0) {
      return {
        succeeded: true,
        strategy: "workday",
        method: "workday",
        ats: "workday",
        atsSlug: `${candidate.tenant}/${candidate.site}`,
        tenant: candidate.tenant,
        site: candidate.site,
        wd: candidate.wd,
        careersUrl: workdayCareersUrl(candidate),
        endpoint: workdayApiUrl(candidate),
        jobs: dedupedJobs,
        errors: [],
        apiAttempts: attempts,
        pageReports,
        capturedApiUrls: [workdayApiUrl(candidate)],
      };
    }
  }

  return {
    succeeded: false,
    strategy: "workday",
    jobs: [],
    errors: attempts.map((attempt) => `${attempt.tenant}/${attempt.site}/${attempt.wd}: ${attempt.error}`),
    apiAttempts: attempts,
    capturedApiUrls: attempts.map((attempt) => attempt.endpoint),
  };
}

function parseAmericanAirlinesMarkdownJobs(company, markdown, baseUrl) {
  const jobs = [];
  const linePattern = /^\*\s+\[([^\]]+)\]\((https:\/\/jobs\.aa\.com\/job\/[^)]+)\)\s+(.+)$/gm;

  for (const match of markdown.matchAll(linePattern)) {
    const [, rawTitle, rawUrl, tail] = match;
    const parts = String(tail || "").split(/\s{2,}/).map(cleanText).filter(Boolean);
    const location = parts.find((part) => /,\s*[A-Z]{2},\s*USA\b|,\s*[^,]+$|United States|Bermuda|Chile|Mexico|Canada/i.test(part)) || null;
    const postedMatch = tail.match(/\b(\d{1,2}\/\d{1,2}\/\d{2,4})\b/);
    const job = makeJob(company, {
      title: rawTitle,
      url: rawUrl,
      location,
      department: null,
      postedAt: postedMatch?.[1] || null,
      baseUrl,
    });

    if (job) jobs.push(job);
  }

  return dedupeByUrl(jobs);
}

async function tryAmericanAirlinesStaticReader(company) {
  const endpoint = "https://r.jina.ai/http://https://jobs.aa.com/search/?q=&locationsearch=";
  const response = await fetchText(endpoint, { headers: { Accept: "text/plain,text/markdown,*/*" }, timeoutMs: 30000 });
  const jobs = response.ok ? parseAmericanAirlinesMarkdownJobs(company, response.text, "https://jobs.aa.com/search/?q=&locationsearch=") : [];

  if (jobs.length === 0) {
    return {
      succeeded: false,
      strategy: "static_reader",
      jobs: [],
      errors: [response.error || `static reader returned ${response.status || "no"} status with 0 jobs`],
      capturedApiUrls: [endpoint],
      pageReports: [{
        pageUrl: endpoint,
        finalUrl: response.finalUrl,
        paginationMethod: "static_reader",
        jobCount: 0,
        newJobCount: 0,
        error: response.error || (response.ok ? "0 jobs" : `HTTP ${response.status}`),
      }],
    };
  }

  return {
    succeeded: true,
    strategy: "static_reader",
    method: "static_reader",
    ats: "custom",
    atsSlug: null,
    careersUrl: "https://jobs.aa.com/search/?q=&locationsearch=",
    endpoint,
    jobs,
    errors: [],
    capturedApiUrls: [endpoint],
    pageReports: [{
      pageUrl: endpoint,
      finalUrl: response.finalUrl,
      paginationMethod: "static_reader",
      jobCount: jobs.length,
      newJobCount: jobs.length,
    }],
  };
}

function oracleFindReqsUrl(offset, limit) {
  const facets = "LOCATIONS%3BWORK_LOCATIONS%3BWORKPLACE_TYPES%3BTITLES%3BCATEGORIES%3BORGANIZATIONS%3BPOSTING_DATES%3BFLEX_FIELDS";
  const expand = "requisitionList.workLocation,requisitionList.otherWorkLocations,requisitionList.secondaryLocations,flexFieldsFacet.values,requisitionList.requisitionFlexFields";
  return `https://eeho.fa.us2.oraclecloud.com/hcmRestApi/resources/latest/recruitingCEJobRequisitions?onlyData=true&expand=${expand}&finder=findReqs;siteNumber=CX_45001,facetsList=${facets},offset=${offset},limit=${limit},sortBy=POSTING_DATES_DESC`;
}

async function tryOracleRecruitingApis(company) {
  const attempts = [];
  const allJobs = [];

  const getOracle = async (url) => {
    const response = await fetchJson(url, { headers: { Accept: "application/json" } });
    const extracted = response.ok ? extractJobsFromJson(company, response.json, response.finalUrl) : { jobs: [], jsonPath: null };
    attempts.push({
      strategy: "oracle_api",
      method: "GET",
      endpoint: url,
      httpStatus: response.status,
      finalUrl: response.finalUrl,
      succeeded: extracted.jobs.length > 0,
      jobCount: extracted.jobs.length,
      jsonPath: extracted.jsonPath,
      error: response.error || (response.ok ? null : `HTTP ${response.status}`),
    });
    allJobs.push(...extracted.jobs);
    return { response, extracted };
  };

  await getOracle("https://careers.oracle.com/oracleoutside/OracleInternalJobReq/1/refreshFacet/318c8bb6f553100021d223d9780d30be");

  const taleoUrl = "https://oracle.taleo.net/careersection/REST/jobboard/requisition/list?lang=en&portal=101430233";
  const taleoBodyVariants = [
    { pageNo: 1, pageSize: ORACLE_PAGE_SIZE },
    { limit: ORACLE_PAGE_SIZE, offset: 0 },
    { requisitionList: [], page: 1, size: ORACLE_PAGE_SIZE },
  ];

  for (const body of taleoBodyVariants) {
    const response = await fetchJson(taleoUrl, {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    });
    const extracted = response.ok ? extractJobsFromJson(company, response.json, response.finalUrl) : { jobs: [], jsonPath: null };
    attempts.push({
      strategy: "oracle_taleo",
      method: "POST",
      endpoint: taleoUrl,
      requestBody: body,
      httpStatus: response.status,
      finalUrl: response.finalUrl,
      succeeded: extracted.jobs.length > 0,
      jobCount: extracted.jobs.length,
      jsonPath: extracted.jsonPath,
      error: response.error || (response.ok ? null : `HTTP ${response.status}`),
    });
    allJobs.push(...extracted.jobs);
    if (extracted.jobs.length > 0) break;
  }

  const hcmBase = "https://eeho.fa.us2.oraclecloud.com/hcmRestApi/resources/latest/recruitingCEJobRequisitions?onlyData=true";
  for (let offset = 0; offset < MAX_API_PAGES * ORACLE_PAGE_SIZE; offset += ORACLE_PAGE_SIZE) {
    const url = `${hcmBase}&limit=${ORACLE_PAGE_SIZE}&offset=${offset}`;
    const { response, extracted } = await getOracle(url);
    if (!response.ok || extracted.jobs.length === 0) break;
    if (extracted.jobs.length < ORACLE_PAGE_SIZE) break;
  }

  const findReqsLimit = 50;
  for (let offset = 0; offset < MAX_API_PAGES * findReqsLimit; offset += findReqsLimit) {
    const url = oracleFindReqsUrl(offset, findReqsLimit);
    const response = await fetchJson(url, { headers: { Accept: "application/json" } });
    const requisitions = response.ok && Array.isArray(response.json?.items?.[0]?.requisitionList)
      ? response.json.items[0].requisitionList
      : [];
    const extracted = response.ok
      ? {
          jobs: extractJobsFromArray(company, requisitions, response.finalUrl),
          jsonPath: requisitions.length > 0 ? "$.items[0].requisitionList" : null,
        }
      : { jobs: [], jsonPath: null };
    const total = Number(response.json?.items?.[0]?.TotalJobsCount);

    attempts.push({
      strategy: "oracle_findReqs",
      method: "GET",
      endpoint: url,
      httpStatus: response.status,
      finalUrl: response.finalUrl,
      succeeded: extracted.jobs.length > 0,
      jobCount: extracted.jobs.length,
      totalAvailable: Number.isFinite(total) ? total : null,
      jsonPath: extracted.jsonPath,
      error: response.error || (response.ok ? null : `HTTP ${response.status}`),
    });

    allJobs.push(...extracted.jobs);
    if (!response.ok || extracted.jobs.length === 0) break;
    if (Number.isFinite(total) && offset + findReqsLimit >= total) break;
    if (extracted.jobs.length < findReqsLimit) break;
  }

  const jobs = dedupeByUrl(allJobs).slice(0, MAX_JOBS_PER_COMPANY);
  if (jobs.length > 0) {
    return {
      succeeded: true,
      strategy: "oracle_api",
      method: "oracle_api",
      ats: "oracle",
      atsSlug: null,
      careersUrl: "https://careers.oracle.com/en/sites/jobsearch/jobs",
      endpoint: attempts.find((attempt) => attempt.succeeded)?.endpoint || null,
      jobs,
      errors: [],
      apiAttempts: attempts,
      capturedApiUrls: attempts.map((attempt) => attempt.endpoint),
    };
  }

  return {
    succeeded: false,
    strategy: "oracle_api",
    jobs: [],
    errors: attempts.map((attempt) => `${attempt.endpoint}: ${attempt.error || "0 jobs"}`),
    apiAttempts: attempts,
    capturedApiUrls: attempts.map((attempt) => attempt.endpoint),
  };
}

async function parseJsonResponse(response) {
  const contentType = response.headers()["content-type"] || "";
  const url = response.url();
  if (!/json|javascript|text\/plain/i.test(contentType) && !/(api|job|search|requisition|career)/i.test(url)) return null;

  try {
    return await response.json();
  } catch {
    try {
      const text = await response.text();
      const trimmed = text.trim();
      if (!trimmed.startsWith("{") && !trimmed.startsWith("[")) return null;
      return JSON.parse(trimmed);
    } catch {
      return null;
    }
  }
}

function createNetworkCapture(page, company, config) {
  const captured = new Map();
  const pending = [];

  page.on("response", (response) => {
    const request = response.request();
    const resourceType = request.resourceType();
    const url = response.url();
    const interesting = resourceType === "xhr"
      || resourceType === "fetch"
      || config.apiUrlPattern?.test(url)
      || /(api|job|search|requisition|career)/i.test(url);

    if (!interesting) return;

    const task = (async () => {
      const json = await parseJsonResponse(response);
      if (!json) return;

      const extracted = extractJobsFromJson(company, json, url);
      const shouldKeep = extracted.jobs.length > 0 || config.apiUrlPattern?.test(url);
      if (!shouldKeep) return;

      captured.set(url, {
        url,
        method: request.method(),
        resourceType,
        httpStatus: response.status(),
        jobCount: extracted.jobs.length,
        jsonPath: extracted.jsonPath,
        candidateArrays: extracted.candidateArrays,
        jobs: extracted.jobs,
      });
    })().catch(() => {});

    pending.push(task);
  });

  return {
    async drain() {
      await Promise.allSettled(pending.splice(0));
    },
    capturedApiUrls() {
      return [...captured.values()].map(({ jobs: _jobs, ...entry }) => entry);
    },
    jobs() {
      return dedupeByUrl([...captured.values()].flatMap((entry) => entry.jobs || []));
    },
  };
}

async function waitForPageSettle(page, company, config) {
  try {
    await page.waitForLoadState("networkidle", { timeout: NETWORK_IDLE_TIMEOUT_MS });
  } catch {
    // Some careers apps keep long-lived requests open; the fixed settle delay below is still required.
  }

  if (config.waitForReact) {
    await page.waitForFunction(() => Boolean(document.querySelector("[data-reactroot]") || window.React || window.__REACT_DEVTOOLS_GLOBAL_HOOK__), { timeout: 10000 }).catch(() => {});
  }

  await page.waitForTimeout(config.teslaBotWait ? PAGE_SETTLE_MS + 3000 : PAGE_SETTLE_MS);

  if (company.id === "tesla") {
    await page.mouse.move(500, 300).catch(() => {});
    await page.waitForTimeout(500);
    await page.mouse.move(700, 400).catch(() => {});
    await page.waitForTimeout(1000);
  }
}

async function navigateAndSettle(page, company, config, url) {
  await page.goto(url, { waitUntil: "domcontentloaded", timeout: NAVIGATION_TIMEOUT_MS });

  if (config.teslaBotWait) {
    await page.waitForTimeout(TESLA_PRE_INTERACTION_WAIT_MS);
  }

  await waitForPageSettle(page, company, config);
}

async function extractJobsFromDom(page, company, config) {
  const extracted = await page.evaluate(({ companyId, selectors }) => {
    const clean = (value) => String(value || "").replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim();
    const roleText = /\b(account|administrator|advisor|agent|analyst|architect|associate|attendant|backend|business|cashier|client|cloud|consultant|counsel|crew|customer|data|designer|developer|director|engineer|executive|finance|flight|frontend|full[- ]stack|growth|intern|lead|legal|machine learning|manager|marketing|member|mechanic|operations|pilot|principal|product|program|project|qa|quality|recruit|representative|research|sales|scientist|security|senior|software|specialist|staff|store|strategy|success|support|systems|technical|technician)\b/i;
    const genericTitle = /^(about|all jobs|all open positions|apply|apply now|back to jobs|benefits|career|careers|create alert|departments?|explore jobs|find your role|job|jobs|learn more|life at\b|locations?|login|open positions|open roles|privacy|read more|search|search jobs|see jobs|see open jobs|see open roles|show less|show more|skip to content|teams?|view all jobs|view all openings|view all roles|view jobs)$/i;

    function safeAll(root, selector, max = 2500) {
      if (!selector) return [];
      try {
        return [...(root || document).querySelectorAll(selector)].slice(0, max);
      } catch {
        return [];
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
      const url = normalize(href);
      if (!url) return false;

      const parsed = new URL(url);
      const host = parsed.hostname.toLowerCase();
      const path = parsed.pathname.toLowerCase().replace(/\/+$/, "");
      const pathAndQuery = `${path}${parsed.search}`;
      const pathText = path.replace(/[-_/]+/g, " ");

      if (companyId === "oracle") {
        return host === "careers.oracle.com" && /\/en\/sites\/jobsearch\/job\/\d+/i.test(path);
      }

      if (/\/(?:about|benefits|blog|culture|events?|faqs?|how-we-hire|internships?|locations?|login|privacy|students?|teams?)\//i.test(path)) return false;
      if (/greenhouse\.io|myworkdayjobs\.com|oraclecloud\.com|oracle\.com|jobs\.aa\.com|tesla\.com|bloomberg\.com/i.test(host) && /(job|jobs|requisition|career|search)/i.test(pathAndQuery)) return true;
      if (/[?&](?:gh_jid|jobId|job_id|req(?:uisition)?(?:Id|id)?|jobReqId)=/i.test(parsed.search)) return true;
      if (/\/(?:job|jobs|position|positions|opening|openings|role|roles|jobdetail)\//i.test(pathAndQuery)) return true;
      if (/\/careers?\//i.test(path) && (/\b\d{4,}|[a-f0-9-]{12,}\b/i.test(path) || roleText.test(`${title} ${pathText}`))) return true;
      return false;
    }

    function closestContainer(element) {
      return element.closest?.('[data-job-id], [data-ph-id], [class*="job" i], [class*="req" i], [class*="position" i], li, article, tr, [role="listitem"]') || element;
    }

    function textFrom(container, selectorList) {
      for (const selector of selectorList) {
        const element = safeAll(container, selector, 1)[0];
        const text = clean(element?.innerText || element?.textContent);
        if (text) return text;
      }
      return null;
    }

    function bestLink(element) {
      const candidates = [];
      if (element.matches?.("a[href]")) candidates.push(element);
      candidates.push(...safeAll(element, 'a[href*="/job"], a[href*="/jobs/"], a[href*="/careers/"], a[href*="/career/"], a[href*="/position"], a[href*="/role"], a[href*="job-boards.greenhouse.io"], a[href*="myworkdayjobs.com"]'));
      candidates.push(...safeAll(element, "a[href]", 50));

      return candidates.find((candidate) => {
        const text = clean(candidate.innerText || candidate.getAttribute("aria-label") || candidate.getAttribute("title"));
        return !genericTitle.test(text) && likelyJobUrl(candidate.getAttribute("href"), text);
      }) || candidates.find((candidate) => likelyJobUrl(candidate.getAttribute("href"))) || null;
    }

    function titleFor(container, link) {
      const values = [];
      for (const selector of [
        '[data-automation-id="jobTitle"]',
        '[data-automation="job-title"]',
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
      ]) {
        for (const element of safeAll(container, selector, 10)) {
          values.push(clean(element.innerText || element.textContent));
        }
      }

      values.push(clean(link?.innerText || link?.textContent));
      values.push(clean(link?.getAttribute?.("aria-label")));
      values.push(clean(link?.getAttribute?.("title")));

      for (const value of values) {
        for (const line of value.split(/\n| {2,}/).map(clean).filter(Boolean)) {
          const title = line.replace(/\s*(apply now|apply|view job|learn more)$/i, "");
          if (title && title.length >= 3 && title.length <= 180 && !genericTitle.test(title)) return title;
        }
      }

      return null;
    }

    function locationFor(container, title, department) {
      const explicit = textFrom(container, [
        '[data-automation-id*="location" i]',
        '[data-testid*="location" i]',
        '[data-test-id*="location" i]',
        '[class*="location" i]',
        '[class*="city" i]',
        '[class*="office" i]',
      ]);
      if (explicit && explicit !== title && explicit !== department && explicit.length <= 180) return explicit;

      const texts = safeAll(container, "span, p, div", 100)
        .map((node) => clean(node.innerText || node.textContent))
        .filter((text, index, values) => {
          if (!text || values.indexOf(text) !== index || text === title || text === department || text.length > 180) return false;
          if (/^(apply|apply now|new|full time|part time|posted|posted .+ ago)$/i.test(text)) return false;
          return /\b(remote|hybrid|United States|Canada|India|UK|London|New York|San Francisco|Seattle|Atlanta|Los Angeles|Toronto|Austin|Chicago|Boston|Denver|Dallas|Fort Worth|Palo Alto|Fremont|California|CA|NY|TX|WA)\b/i.test(text);
        });

      return texts[0] || null;
    }

    function departmentFor(container, title) {
      const explicit = textFrom(container, [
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

    function jobFromElement(element) {
      const container = closestContainer(element);
      const link = bestLink(container);
      if (!link) return null;

      const title = titleFor(container, link);
      const url = normalize(link.getAttribute("href"));
      if (!title || !url || genericTitle.test(title) || !likelyJobUrl(url, title)) return null;
      if (!roleText.test(title) && title.split(/\s+/).length < 2) return null;

      const department = departmentFor(container, title);
      const location = locationFor(container, title, department);
      const combinedText = clean(`${title} ${location || ""} ${department || ""} ${container.innerText || ""}`);

      return {
        title,
        url,
        location,
        department,
        remote: /\bremote\b/i.test(combinedText),
      };
    }

    const selectorGroups = [
      ...selectors,
      '[data-testid*="job" i], [data-testid*="listing" i], [data-automation-id*="job" i], [data-qa*="job" i], [data-test-id*="position" i]',
      '[class*="job-listing" i], [class*="jobListing"], [class*="job-item" i], [class*="job-card" i], [class*="job-post" i], [class*="position-card" i], [class*="req-listing" i]',
      'a[href*="/job"], a[href*="/jobs/"], a[href*="/careers/"], a[href*="/career/"], a[href*="/position"], a[href*="/role"]',
    ];

    const candidates = selectorGroups.map((selector) => {
      const jobs = [];
      const seen = new Set();

      for (const element of safeAll(document, selector)) {
        const job = jobFromElement(element);
        if (!job || seen.has(job.url)) continue;
        seen.add(job.url);
        jobs.push(job);
      }

      return { selector, jobs };
    });

    const chosen = candidates.sort((a, b) => b.jobs.length - a.jobs.length)[0];

    return {
      jobs: chosen?.jobs || [],
      selectorsUsed: chosen?.jobs?.length ? [chosen.selector] : [],
      selectorDiagnostics: candidates.map((candidate) => ({ selector: candidate.selector, jobCount: candidate.jobs.length })),
    };
  }, { companyId: company.id, selectors: config.selectors || [] });

  return {
    ...extracted,
    jobs: extracted.jobs
      .map((job) => makeJob(company, { ...job, baseUrl: page.url() }))
      .filter(Boolean),
  };
}

async function clickLoadMore(page) {
  const locators = [
    page.getByRole("button", { name: /load more jobs?|show more jobs?|show more positions/i }),
    page.getByRole("button", { name: /^next$/i }),
    page.getByRole("link", { name: /^next$/i }),
    page.locator('button[aria-label="next"], button[aria-label="Next"], a[aria-label="next"], a[aria-label="Next"]'),
  ];

  for (const locator of locators) {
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

function paginationUrl(baseUrl, pattern, pageIndex) {
  try {
    const url = new URL(baseUrl);
    const value = pattern.start + ((pageIndex - 1) * pattern.step);
    url.searchParams.set(pattern.param, String(value));
    return url.toString();
  } catch {
    return null;
  }
}

async function scrapeWithPlaywright(company, context) {
  const config = PLAYWRIGHT_TARGETS[company.id];
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  const capture = createNetworkCapture(page, company, config);
  const jobsByUrl = new Map();
  const pageReports = [];
  const errors = [];
  const selectorsUsed = new Set();
  let activeCareersUrl = config.urls[0];
  let finalUrl = null;

  async function absorb(pageUrl, method) {
    await capture.drain();

    const networkJobs = capture.jobs();
    let newNetworkJobs = 0;
    for (const job of networkJobs) {
      if (jobsByUrl.has(job.url)) continue;
      jobsByUrl.set(job.url, job);
      newNetworkJobs += 1;
    }

    const dom = await extractJobsFromDom(page, company, config);
    for (const selector of dom.selectorsUsed || []) selectorsUsed.add(selector);

    let newDomJobs = 0;
    for (const job of dom.jobs) {
      if (jobsByUrl.has(job.url)) continue;
      jobsByUrl.set(job.url, job);
      newDomJobs += 1;
    }

    pageReports.push({
      pageUrl,
      finalUrl: page.url(),
      paginationMethod: method,
      domJobCount: dom.jobs.length,
      networkJobCount: networkJobs.length,
      newJobCount: newNetworkJobs + newDomJobs,
      selectorsUsed: dom.selectorsUsed,
      selectorDiagnostics: dom.selectorDiagnostics,
    });

    return newNetworkJobs + newDomJobs;
  }

  try {
    for (const url of config.urls) {
      try {
        await navigateAndSettle(page, company, config, url);
        activeCareersUrl = url;
        finalUrl = page.url();
        const newJobs = await absorb(url, "initial");
        if (newJobs > 0 || jobsByUrl.size > 0) break;
      } catch (error) {
        errors.push(`${url}: ${error?.message || "navigation failed"}`);
      }
    }

    if (jobsByUrl.size < 100) {
      for (const pattern of config.pagination || []) {
        let foundPatternJobs = false;
        for (let pageIndex = 1; pageIndex < MAX_PLAYWRIGHT_PAGES; pageIndex += 1) {
          const nextUrl = paginationUrl(activeCareersUrl, pattern, pageIndex);
          if (!nextUrl) break;

          try {
            await navigateAndSettle(page, company, config, nextUrl);
            finalUrl = page.url();
            const newJobs = await absorb(nextUrl, `url_${pattern.param}`);
            if (newJobs === 0) break;
            foundPatternJobs = true;
          } catch (error) {
            errors.push(`${nextUrl}: ${error?.message || "navigation failed"}`);
            break;
          }
        }
        if (foundPatternJobs) break;
      }
    }

    if (config.loadMore && jobsByUrl.size < 100) {
      for (let index = 0; index < 5; index += 1) {
        const clicked = await clickLoadMore(page);
        if (!clicked) break;
        const newJobs = await absorb(page.url(), "load_more");
        if (newJobs === 0) break;
      }
    }

    if (config.scroll && jobsByUrl.size < 100) {
      for (let index = 0; index < 5; index += 1) {
        const before = jobsByUrl.size;
        await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
        await page.waitForTimeout(PAGE_SETTLE_MS);
        await capture.drain();
        const newJobs = await absorb(page.url(), "scroll");
        if (jobsByUrl.size <= before && newJobs === 0) break;
      }
    }
  } finally {
    await capture.drain();
    finalUrl = page.url();
    await page.close().catch(() => {});
  }

  const jobs = dedupeByUrl([...jobsByUrl.values()]).slice(0, MAX_JOBS_PER_COMPANY);
  if (jobs.length === 0 && errors.length === 0) errors.push("no job listings found from captured APIs or rendered DOM");

  return {
    succeeded: jobs.length > 0,
    strategy: "playwright",
    method: "playwright",
    ats: "custom",
    atsSlug: null,
    requestedUrl: config.urls[0],
    careersUrl: activeCareersUrl,
    finalUrl,
    jobs,
    errors,
    pageReports,
    selectorsUsed: [...selectorsUsed],
    capturedApiUrls: capture.capturedApiUrls(),
  };
}

async function scrapeCompany(company, context) {
  let apiResult = null;

  if (company.id === "bloomberg" || company.id === "tesla") {
    apiResult = await tryGreenhouse(company);
    if (apiResult.succeeded) return apiResult;
  }

  if (company.id === "bloomberg") {
    const avatureResult = await tryBloombergAvature(company);
    if (avatureResult.succeeded) {
      return {
        ...avatureResult,
        errors: [...(apiResult?.errors || []), ...(avatureResult.errors || [])],
        apiAttempts: apiResult?.apiAttempts || [],
        capturedApiUrls: [...(apiResult?.capturedApiUrls || []), ...(avatureResult.capturedApiUrls || [])],
      };
    }
    apiResult = {
      ...avatureResult,
      errors: [...(apiResult?.errors || []), ...(avatureResult.errors || [])],
      apiAttempts: apiResult?.apiAttempts || [],
      capturedApiUrls: [...(apiResult?.capturedApiUrls || []), ...(avatureResult.capturedApiUrls || [])],
    };
  }

  if (company.id === "oracle") {
    apiResult = await tryOracleRecruitingApis(company);
    if (apiResult.succeeded) return apiResult;
  }

  if (company.id === "american-airlines") {
    apiResult = await tryAmericanAirlinesWorkday(company);
    if (apiResult.succeeded) return apiResult;

    const staticReaderResult = await tryAmericanAirlinesStaticReader(company);
    if (staticReaderResult.succeeded) {
      return {
        ...staticReaderResult,
        errors: [...(apiResult?.errors || []), ...(staticReaderResult.errors || [])],
        apiAttempts: apiResult?.apiAttempts || [],
        capturedApiUrls: [...(apiResult?.capturedApiUrls || []), ...(staticReaderResult.capturedApiUrls || [])],
      };
    }
    apiResult = {
      ...staticReaderResult,
      errors: [...(apiResult?.errors || []), ...(staticReaderResult.errors || [])],
      apiAttempts: apiResult?.apiAttempts || [],
      capturedApiUrls: [...(apiResult?.capturedApiUrls || []), ...(staticReaderResult.capturedApiUrls || [])],
    };
  }

  const playwrightResult = await scrapeWithPlaywright(company, context);
  const errors = [
    ...(apiResult?.errors || []),
    ...(playwrightResult.errors || []),
  ];
  const capturedApiUrls = [
    ...(apiResult?.capturedApiUrls || []),
    ...(playwrightResult.capturedApiUrls || []),
  ];

  if (playwrightResult.succeeded) {
    return {
      ...playwrightResult,
      errors: errors.filter((error) => !/HTTP 404/i.test(error)),
      apiAttempts: apiResult?.apiAttempts || [],
      capturedApiUrls,
    };
  }

  return {
    id: company.id,
    name: company.name,
    strategy: "failed",
    method: "all_strategies",
    ats: null,
    atsSlug: null,
    requestedUrl: playwrightResult.requestedUrl || null,
    careersUrl: playwrightResult.careersUrl || company.careersUrl || null,
    finalUrl: playwrightResult.finalUrl || null,
    succeeded: false,
    jobCount: 0,
    newJobCount: 0,
    pagesScraped: 0,
    pagesFetched: playwrightResult.pageReports?.length || 0,
    selectorsUsed: playwrightResult.selectorsUsed || [],
    errors: errors.length > 0 ? errors : ["all strategies failed"],
    apiAttempts: apiResult?.apiAttempts || [],
    capturedApiUrls,
    jobs: [],
    pageReports: playwrightResult.pageReports || [],
  };
}

function normalizeResult(company, result) {
  const jobs = dedupeByUrl(result.jobs || []);
  const succeeded = jobs.length > 0;

  return {
    id: company.id,
    name: company.name,
    strategy: result.strategy || (succeeded ? "unknown" : "failed"),
    method: result.method || result.strategy || null,
    ats: result.ats || (succeeded ? "custom" : null),
    atsSlug: result.atsSlug || null,
    endpoint: result.endpoint || null,
    requestedUrl: result.requestedUrl || null,
    careersUrl: result.careersUrl || company.careersUrl || null,
    finalUrl: result.finalUrl || null,
    succeeded,
    jobCount: jobs.length,
    newJobCount: 0,
    pagesScraped: result.pageReports?.filter((report) => report.newJobCount > 0).length || 0,
    pagesFetched: result.pageReports?.length || 0,
    selectorsUsed: result.selectorsUsed || [],
    errors: succeeded ? (result.errors || []) : (result.errors?.length ? result.errors : ["all strategies failed"]),
    apiAttempts: result.apiAttempts || [],
    capturedApiUrls: result.capturedApiUrls || [],
    pageReports: result.pageReports || [],
    jobs,
  };
}

function mergeJobs(existingJobs, scrapedJobs) {
  const seenUrls = new Set();
  const merged = [];
  const added = [];

  for (const job of existingJobs) {
    if (TARGET_COMPANY_IDS.has(job?.companyId) && job?.source === SOURCE) continue;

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
    capturedApiUrls: (metadata.capturedApiUrls || []).map((entry) => typeof entry === "string" ? { url: entry } : entry),
    sampleJobs: jobs.slice(0, 5).map((job) => ({
      title: job.title,
      url: job.url,
      location: job.location,
      department: job.department,
    })),
  };
}

function summarizeRun(results, addedJobs, allJobs) {
  const successful = results.filter((result) => result.succeeded);
  const failed = results.filter((result) => !result.succeeded);

  return {
    targetCompanies: results.length,
    succeeded: successful.length,
    failed: failed.length,
    totalJobsFetched: results.reduce((sum, result) => sum + result.jobCount, 0),
    totalNewJobsAdded: addedJobs.length,
    totalJobsInFile: allJobs.length,
  };
}

function logResult(result) {
  if (result.succeeded) {
    if (result.strategy === "greenhouse") {
      console.log(`✓ ${result.name} — greenhouse (${result.atsSlug}) — ${formatNumber(result.jobCount)} jobs`);
      return;
    }

    if (result.strategy === "workday") {
      console.log(`✓ ${result.name} — workday (${result.atsSlug}) — ${formatNumber(result.jobCount)} jobs`);
      return;
    }

    console.log(`✓ ${result.name} — ${result.method || result.strategy} — ${formatNumber(result.jobCount)} jobs`);
    return;
  }

  const captured = (result.capturedApiUrls || [])
    .map((entry) => typeof entry === "string" ? entry : entry.url)
    .filter(Boolean);
  const suffix = captured.length > 0 ? `, captured API URL: ${captured[0]}` : "";
  console.log(`✗ ${result.name} — all strategies failed${suffix}`);
}

async function main() {
  const companies = JSON.parse(await readFile(COMPANIES_PATH, "utf8"));
  const companiesById = new Map(companies.map((company) => [company.id, company]));
  const targets = TARGET_COMPANIES.map((id) => companiesById.get(id)).filter(Boolean);

  if (targets.length !== TARGET_COMPANIES.length) {
    const found = new Set(targets.map((company) => company.id));
    const missing = TARGET_COMPANIES.filter((id) => !found.has(id));
    throw new Error(`Missing companies in data/companies.json: ${missing.join(", ")}`);
  }

  const browser = await chromium.launch({
    headless: true,
    args: [
      "--disable-http2",
      "--no-sandbox",
      "--disable-setuid-sandbox",
      "--disable-blink-features=AutomationControlled",
    ],
  });
  const context = await browser.newContext({
    userAgent: USER_AGENT,
    viewport: { width: 1440, height: 900 },
    extraHTTPHeaders: EXTRA_HTTP_HEADERS,
  });
  const results = [];

  try {
    for (let index = 0; index < targets.length; index += 1) {
      const company = targets[index];
      const result = normalizeResult(company, await scrapeCompany(company, context));
      results.push(result);
      logResult(result);

      if (index < targets.length - 1) await sleep(COMPANY_DELAY_MS);
    }
  } finally {
    await context.close().catch(() => {});
    await browser.close().catch(() => {});
  }

  const existingJobs = await readJsonIfExists(JOBS_PATH, []);
  const scrapedJobs = dedupeByUrl(results.flatMap((result) => result.jobs));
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
  const scrapeReport = {
    generatedAt: FETCHED_AT,
    type: REPORT_TYPE,
    source: SOURCE,
    summary: summarizeRun(results, addedJobs, allJobs),
    companies: results.map(reportCompany),
  };

  await writeFile(JOBS_PATH, `${JSON.stringify(allJobs, null, 2)}\n`);
  await writeFile(COMPANIES_PATH, `${JSON.stringify(updatedCompanies, null, 2)}\n`);
  await appendScrapeReport(scrapeReport);

  console.log("");
  console.log("Summary");
  console.log(`Succeeded: ${successful.length}`);
  console.log(`Failed: ${failed.length}`);
  console.log(`Total new jobs: ${addedJobs.length}`);

  if (failed.length > 0) {
    console.log("Failed companies:");
    for (const result of failed) {
      console.log(`- ${result.name}: ${result.errors.slice(0, 3).join("; ") || "all strategies failed"}`);
    }
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
