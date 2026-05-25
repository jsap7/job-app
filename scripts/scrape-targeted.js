import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { chromium } from "playwright";

const COMPANIES_PATH = new URL("../data/companies.json", import.meta.url);
const JOBS_PATH = new URL("../data/jobs.json", import.meta.url);
const SCRAPE_REPORT_PATH = new URL("../data/scrape-report.json", import.meta.url);

const FETCHED_AT = new Date().toISOString();
const SOURCE = "targeted";
const MAX_PAGES = 10;
const NAVIGATION_TIMEOUT_MS = 30000;
const NETWORK_IDLE_TIMEOUT_MS = 15000;
const PAGE_SETTLE_MS = 5000;
const CHROME_UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36";
const COMPANY_IDS_FILTER = new Set(
  (process.env.COMPANY_IDS || "")
    .split(",")
    .map((id) => id.trim())
    .filter(Boolean),
);

const TARGETED_COMPANIES = {
  adobe: { careersUrl: "https://adobe.wd5.myworkdayjobs.com/external_advanced", issue: "http2_error" },
  "electronic-arts": { careersUrl: "https://ea.gr8people.com/jobs", issue: "http2_error" },
  lyft: { careersUrl: "https://www.lyft.com/careers", issue: "wrong_url", noDiscovery: true },
  redfin: { careersUrl: "https://redfin.wd1.myworkdayjobs.com/redfin-careers", issue: "wrong_url" },
  chipotle: { careersUrl: "https://jobs.chipotle.com/", issue: "zero_jobs" },
  ebay: { careersUrl: "https://jobs.ebayinc.com/us/en", issue: "zero_jobs" },
  fanatics: { careersUrl: "https://www.fanaticsinc.com/careers", issue: "zero_jobs" },
  instacart: { careersUrl: "https://instacart.careers/current-openings", issue: "zero_jobs" },
  paramount: { careersUrl: "https://www.paramount.com/careers", issue: "zero_jobs" },
  "rite-aid": { careersUrl: "https://riteaid.jobsoid.com/", issue: "zero_jobs" },
  salesforce: { careersUrl: "https://www.salesforce.com/company/careers/", issue: "zero_jobs" },
  sweetgreen: { careersUrl: "https://careers.sweetgreen.com/", issue: "zero_jobs" },
  unity: { careersUrl: "https://unity.com/careers", issue: "zero_jobs" },
  whatnot: { careersUrl: "https://careers.whatnot.com/", issue: "zero_jobs" },
};

const FALLBACK_URLS = {
  adobe: [
    "https://careers.adobe.com/us/en/search-results?from=0&s=1",
    "https://careers.adobe.com/us/en/search-results",
  ],
  "electronic-arts": ["https://jobs.ea.com/en_US/careers"],
  ebay: ["https://jobs.ebayinc.com/us/en/search-results?from=0&s=1"],
  fanatics: ["https://fa-exki-saasfaprod1.fa.ocs.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1"],
  paramount: ["https://careers.paramount.com/go/All-Current-Job-Opportunities/8710000/"],
  redfin: [
    "https://careers.rocket.com/us/en/search-results?from=0&s=1&keywords=redfin",
    "https://careers.rocket.com/us/en/teams/real-estate",
  ],
  salesforce: ["https://careers.salesforce.com/en/jobs/"],
  sweetgreen: ["https://careers.sweetgreen.com/departments/63117/finance-6374"],
  unity: ["https://unity.com/careers/positions"],
  whatnot: ["https://jobs.whatnot.com/"],
};

const GREENHOUSE_APIS = {
  chipotle: "https://boards-api.greenhouse.io/v1/boards/chipotle/jobs",
  instacart: "https://boards-api.greenhouse.io/v1/boards/instacart/jobs",
  salesforce: "https://boards-api.greenhouse.io/v1/boards/salesforce/jobs",
  unity: "https://boards-api.greenhouse.io/v1/boards/unity/jobs",
};

const GENERIC_TITLE_PATTERN = /^(about|all jobs|all open positions|apply|apply now|back to jobs|benefits|career|careers|departments?|explore jobs|find your role|job|jobs|learn more|life at\b|locations?|login|open positions|open roles|privacy|read more|search|search jobs|see jobs|see open jobs|see open roles|show less|show more|skip to content|teams?|view all jobs|view all openings|view all roles|view jobs)$/i;
const ROLE_TEXT_PATTERN = /\b(account|administrator|advisor|agent|analyst|architect|associate|backend|business|cashier|client|cloud|consultant|counsel|crew|customer|data|designer|developer|director|engineer|executive|finance|frontend|full[- ]stack|growth|intern|lead|legal|machine learning|manager|marketing|member|operations|principal|product|program|project|qa|quality|recruit|representative|research|sales|scientist|security|senior|software|specialist|staff|store|strategy|success|support|systems|technical|technician)\b/i;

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

function isLikelyJobTitle(value) {
  const text = cleanText(value);
  if (!text || text.length < 3 || text.length > 180 || GENERIC_TITLE_PATTERN.test(text)) return false;
  if (ROLE_TEXT_PATTERN.test(text)) return true;
  return text.split(/\s+/).length >= 2 && !/\b(benefits|culture|privacy|talent community)\b/i.test(text);
}

function makeJob(company, fields) {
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
    postedAt: fields.postedAt || null,
    fetchedAt: FETCHED_AT,
    source: SOURCE,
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

async function fetchText(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: {
      "user-agent": CHROME_UA,
      accept: "application/json,text/html,application/xml,text/xml,*/*",
      "accept-language": "en-US,en;q=0.9",
      ...(options.headers || {}),
    },
  });
  const text = await response.text();

  return { ok: response.ok, status: response.status, url: response.url, text, headers: response.headers };
}

async function fetchJson(url, options = {}) {
  const response = await fetchText(url, options);

  try {
    return { ...response, json: JSON.parse(response.text) };
  } catch {
    return { ...response, json: null };
  }
}

function locationFromGreenhouse(job) {
  const locations = [];
  if (job.location?.name) locations.push(job.location.name);
  if (Array.isArray(job.offices)) {
    for (const office of job.offices) {
      if (office?.name && !locations.includes(office.name)) locations.push(office.name);
    }
  }
  return locations.join(" | ") || null;
}

async function scrapeGreenhouseApi(company, apiUrl) {
  const response = await fetchJson(apiUrl);
  if (!response.ok || !Array.isArray(response.json?.jobs)) {
    return {
      jobs: [],
      method: "greenhouse_api",
      errors: [`${apiUrl}: HTTP ${response.status}`],
      pageReports: [{ pageUrl: apiUrl, finalUrl: response.url, paginationMethod: "greenhouse_api", jobCount: 0, newJobCount: 0, selectorsUsed: ["Greenhouse API"] }],
    };
  }

  const jobs = response.json.jobs
    .map((job) => makeJob(company, {
      title: job.title,
      url: job.absolute_url,
      location: locationFromGreenhouse(job),
      department: Array.isArray(job.departments) ? job.departments.map((department) => department.name).filter(Boolean).join(" | ") : null,
      postedAt: job.updated_at || null,
    }))
    .filter(Boolean);

  return {
    jobs: dedupeByUrl(jobs),
    method: "greenhouse_api",
    errors: [],
    pageReports: [{ pageUrl: apiUrl, finalUrl: response.url, paginationMethod: "greenhouse_api", jobCount: jobs.length, newJobCount: jobs.length, selectorsUsed: ["Greenhouse API"] }],
  };
}

async function scrapeWhatnotApi(company) {
  const pageReports = [];
  const errors = [];
  const ashbyUrl = "https://jobs.ashbyhq.com/api/non-user-facing/posting-group/job-postings?organizationHostedJobsPageName=whatnot";
  const ashby = await fetchJson(ashbyUrl);

  pageReports.push({
    pageUrl: ashbyUrl,
    finalUrl: ashby.url,
    paginationMethod: "ashby_api_probe",
    jobCount: Array.isArray(ashby.json?.jobPostings) ? ashby.json.jobPostings.length : 0,
    newJobCount: 0,
    selectorsUsed: ["Ashby posting group API"],
  });

  if (Array.isArray(ashby.json?.jobPostings) && ashby.json.jobPostings.length > 0) {
    const jobs = ashby.json.jobPostings
      .map((posting) => makeJob(company, {
        title: posting.title,
        url: posting.jobUrl || posting.url,
        location: posting.locationName || posting.location,
        department: posting.departmentName || posting.department,
      }))
      .filter(Boolean);
    pageReports[0].newJobCount = jobs.length;
    return { jobs: dedupeByUrl(jobs), method: "ashby_api", errors, pageReports };
  }

  errors.push(`${ashbyUrl}: HTTP ${ashby.status}`);
  const apiUrl = "https://jobs.whatnot.com/api/jobs";
  const response = await fetchJson(apiUrl);
  if (!response.ok || !Array.isArray(response.json?.results)) {
    pageReports.push({ pageUrl: apiUrl, finalUrl: response.url, paginationMethod: "whatnot_api", jobCount: 0, newJobCount: 0, selectorsUsed: ["Whatnot API"] });
    return { jobs: [], method: "whatnot_api", errors: [...errors, `${apiUrl}: HTTP ${response.status}`], pageReports };
  }

  const jobs = response.json.results
    .map((job) => makeJob(company, {
      title: job.title,
      url: job.externalLink || job.jobUrl || `https://jobs.whatnot.com/${job.id}`,
      location: [job.locationName, ...(job.secondaryLocationNames || [])].filter(Boolean).join(" | "),
      department: job.departmentName || job.teamName,
      postedAt: job.publishedDate || null,
      remote: job.isRemote,
      remoteText: job.workplaceType,
    }))
    .filter(Boolean);

  pageReports.push({ pageUrl: apiUrl, finalUrl: response.url, paginationMethod: "whatnot_api", jobCount: jobs.length, newJobCount: jobs.length, selectorsUsed: ["Whatnot API"] });
  return { jobs: dedupeByUrl(jobs), method: "whatnot_api", errors, pageReports };
}

async function scrapeElectronicArtsFeed(company) {
  const jobs = [];
  const pageReports = [];
  const seen = new Set();

  for (let pageIndex = 0; pageIndex < MAX_PAGES; pageIndex += 1) {
    const feedUrl = `https://jobs.ea.com/en_US/careers/Home/feed/?jobRecordsPerPage=20&page=${pageIndex + 1}`;
    const response = await fetchText(feedUrl);
    if (!response.ok) {
      return { jobs, method: "ea_rss_feed", errors: [`${feedUrl}: HTTP ${response.status}`], pageReports };
    }

    const pageJobs = [...response.text.matchAll(/<item>([\s\S]*?)<\/item>/gi)]
      .map((match) => {
        const item = match[1];
        const title = decodeHtml((item.match(/<title><!\[CDATA\[([\s\S]*?)\]\]><\/title>/i) || item.match(/<title>([\s\S]*?)<\/title>/i) || [])[1]);
        const link = decodeHtml((item.match(/<link>([\s\S]*?)<\/link>/i) || [])[1]);
        const code = decodeHtml((item.match(/<description><!\[CDATA\[([\s\S]*?)\]\]><\/description>/i) || [])[1]);
        return makeJob(company, { title, url: link, department: code.replace(/^-\s*/, "") || null });
      })
      .filter(Boolean);

    let newCount = 0;
    for (const job of pageJobs) {
      if (seen.has(job.url)) continue;
      seen.add(job.url);
      jobs.push(job);
      newCount += 1;
    }

    pageReports.push({ pageUrl: feedUrl, finalUrl: response.url, paginationMethod: "ea_rss_feed", jobCount: pageJobs.length, newJobCount: newCount, selectorsUsed: ["EA RSS feed"] });
    if (newCount === 0 || pageJobs.length < 20) break;
  }

  return { jobs: dedupeByUrl(jobs), method: "ea_rss_feed", errors: [], pageReports };
}

async function scrapeWorkdayApi(company, workdayUrl) {
  let parsed;

  try {
    parsed = new URL(workdayUrl);
  } catch {
    return { jobs: [], method: "workday_api", errors: [`invalid Workday URL: ${workdayUrl}`], pageReports: [] };
  }

  const tenant = parsed.hostname.split(".")[0];
  const site = parsed.pathname.split("/").filter(Boolean).pop();
  if (!tenant || !site) {
    return { jobs: [], method: "workday_api", errors: [`cannot infer Workday tenant/site from ${workdayUrl}`], pageReports: [] };
  }

  const apiUrl = `${parsed.origin}/wday/cxs/${tenant}/${site}/jobs`;
  const jobs = [];
  const pageReports = [];
  const errors = [];

  for (let pageIndex = 0; pageIndex < MAX_PAGES; pageIndex += 1) {
    const offset = pageIndex * 20;
    const response = await fetchJson(apiUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ appliedFacets: {}, limit: 20, offset, searchText: "" }),
    });

    if (!response.ok || !Array.isArray(response.json?.jobPostings)) {
      errors.push(`${apiUrl}: HTTP ${response.status}`);
      pageReports.push({ pageUrl: apiUrl, finalUrl: response.url, paginationMethod: "workday_api", jobCount: 0, newJobCount: 0, selectorsUsed: ["Workday API"] });
      break;
    }

    const pageJobs = response.json.jobPostings
      .map((posting) => makeJob(company, {
        title: posting.title,
        url: normalizeUrl(`/en-US/${site}${posting.externalPath}`, parsed.origin),
        location: Array.isArray(posting.locationsText) ? posting.locationsText.join(" | ") : posting.locationsText,
        postedAt: posting.postedOn || null,
      }))
      .filter(Boolean);

    jobs.push(...pageJobs);
    pageReports.push({ pageUrl: `${apiUrl}?offset=${offset}`, finalUrl: response.url, paginationMethod: "workday_api_offset", jobCount: pageJobs.length, newJobCount: pageJobs.length, selectorsUsed: ["Workday API"] });
    if (pageJobs.length < 20 || jobs.length >= response.json.total) break;
  }

  return { jobs: dedupeByUrl(jobs), method: "workday_api", errors: jobs.length > 0 ? [] : errors, pageReports };
}

async function scrapeRiteAidApi(company) {
  const apiUrl = "https://riteaid.jobsoid.com/api/jobs";
  const response = await fetchJson(apiUrl);
  const jobsData = Array.isArray(response.json?.jobs)
    ? response.json.jobs
    : Array.isArray(response.json)
      ? response.json
      : [];

  const jobs = jobsData
    .map((job) => makeJob(company, {
      title: job.title || job.name,
      url: job.url || job.applyUrl || job.jobUrl,
      location: job.location || job.city,
      department: job.department,
    }))
    .filter(Boolean);

  return {
    jobs: dedupeByUrl(jobs),
    method: "jobsoid_api",
    errors: jobs.length > 0 ? [] : [`${apiUrl}: HTTP ${response.status}`],
    pageReports: [{ pageUrl: apiUrl, finalUrl: response.url, paginationMethod: "jobsoid_api", jobCount: jobs.length, newJobCount: jobs.length, selectorsUsed: ["Jobsoid API"] }],
  };
}

function htmlAnchorJobs(company, html, baseUrl, options = {}) {
  const jobs = [];
  const seen = new Set();
  const anchorPattern = /<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;

  for (const match of html.matchAll(anchorPattern)) {
    const href = match[1];
    const rawText = match[2].replace(/<[^>]+>/g, " ");
    const text = decodeHtml(rawText);
    const url = normalizeUrl(href, baseUrl);
    if (!url || seen.has(url)) continue;
    if (options.urlPattern && !options.urlPattern.test(url)) continue;

    let title = text.replace(/\s*(view job|apply now|apply)$/i, "");
    let location = null;
    let department = options.department || null;

    if (options.kind === "chipotle") {
      const parsed = new URL(url);
      const parts = parsed.pathname.split("/").filter(Boolean);
      const roleSlug = parts[2];
      title = roleSlug ? roleSlug.replace(/-/g, " ").replace(/\b\w/g, (letter) => letter.toUpperCase()) : title;
      const locationMatch = text.match(/\b([A-Z][A-Za-z .'-]+,\s*[A-Z]{2})\b/);
      location = locationMatch?.[1] || null;
    }

    if (options.kind === "sweetgreen") {
      const heading = html.match(/<h2[^>]*class=["'][^"']*heading-image[^"']*["'][^>]*>([\s\S]*?)<\/h2>/i);
      department = decodeHtml(heading?.[1]?.replace(/<[^>]+>/g, " ")) || department;
    }

    const job = makeJob(company, { title, url, location, department, baseUrl });
    if (!job) continue;

    seen.add(url);
    jobs.push(job);
  }

  return jobs;
}

async function scrapeStaticLinkPages(company, urls, options = {}) {
  const jobs = [];
  const pageReports = [];
  const errors = [];
  const seen = new Set();

  for (const url of urls) {
    const response = await fetchText(url);
    if (!response.ok) {
      errors.push(`${url}: HTTP ${response.status}`);
      pageReports.push({ pageUrl: url, finalUrl: response.url, paginationMethod: options.method || "static_html", jobCount: 0, newJobCount: 0, selectorsUsed: ["static HTML links"] });
      continue;
    }

    const pageJobs = htmlAnchorJobs(company, response.text, response.url, options);
    let newJobCount = 0;
    for (const job of pageJobs) {
      if (seen.has(job.url)) continue;
      seen.add(job.url);
      jobs.push(job);
      newJobCount += 1;
    }

    pageReports.push({ pageUrl: url, finalUrl: response.url, paginationMethod: options.method || "static_html", jobCount: pageJobs.length, newJobCount, selectorsUsed: ["static HTML links"] });
  }

  return { jobs: dedupeByUrl(jobs), method: options.method || "static_html", errors, pageReports };
}

async function scrapeChipotleStatic(company) {
  const urls = [];
  for (let pageIndex = 0; pageIndex < MAX_PAGES; pageIndex += 1) {
    urls.push(`https://jobs.chipotle.com/search-jobs?from=${pageIndex * 10}&s=1&ac=3341`);
  }
  return scrapeStaticLinkPages(company, urls, {
    method: "chipotle_static_search",
    kind: "chipotle",
    urlPattern: /\/job\//i,
  });
}

async function scrapeParamountStatic(company) {
  const urls = [];
  for (let pageIndex = 0; pageIndex < MAX_PAGES; pageIndex += 1) {
    urls.push(`https://careers.paramount.com/go/All-Current-Job-Opportunities/8710000/${pageIndex * 25}/`);
  }
  return scrapeStaticLinkPages(company, urls, {
    method: "paramount_successfactors_static",
    urlPattern: /\/job\//i,
  });
}

async function scrapeSalesforceStatic(company) {
  const urls = [];
  for (let pageIndex = 1; pageIndex <= MAX_PAGES; pageIndex += 1) {
    urls.push(pageIndex === 1 ? "https://careers.salesforce.com/en/jobs/" : `https://careers.salesforce.com/en/jobs/?page=${pageIndex}`);
  }
  return scrapeStaticLinkPages(company, urls, {
    method: "salesforce_static_jobs",
    urlPattern: /\/en\/jobs\/jr/i,
  });
}

async function scrapeSweetgreenStatic(company) {
  const home = await fetchText("https://careers.sweetgreen.com/");
  if (!home.ok) {
    return { jobs: [], method: "sweetgreen_static_departments", errors: [`https://careers.sweetgreen.com/: HTTP ${home.status}`], pageReports: [] };
  }

  const departmentUrls = [...home.text.matchAll(/href=["'](https:\/\/careers\.sweetgreen\.com\/departments\/[^"']+)["']/gi)]
    .map((match) => match[1])
    .filter((url, index, values) => values.indexOf(url) === index);

  return scrapeStaticLinkPages(company, departmentUrls, {
    method: "sweetgreen_static_departments",
    kind: "sweetgreen",
    urlPattern: /\/jobs\/\d+/i,
  });
}

function decodeJsonEscaped(value) {
  try {
    return JSON.parse(`"${value}"`);
  } catch {
    return value.replace(/\\u0026/g, "&").replace(/\\"/g, '"').replace(/\\\\/g, "\\");
  }
}

async function scrapeUnityStatic(company) {
  const url = "https://unity.com/careers/positions";
  const response = await fetchText(url);
  if (!response.ok) {
    return { jobs: [], method: "unity_static_next_data", errors: [`${url}: HTTP ${response.status}`], pageReports: [] };
  }

  const jobs = [];
  const seen = new Set();
  const pattern = /\{\\"title\\":\\"(.*?)\\",\\"location\\":\\"(.*?)\\",\\"department\\":\\"(.*?)\\",\\"type\\":\\"(.*?)\\",\\"id\\":\\"(.*?)\\"/g;
  for (const match of response.text.matchAll(pattern)) {
    const [, rawTitle, rawLocation, rawDepartment, rawType, rawId] = match;
    const id = decodeJsonEscaped(rawId);
    const url = `https://unity.com/careers/positions/${id}`;
    if (seen.has(url)) continue;
    seen.add(url);

    const job = makeJob(company, {
      title: decodeJsonEscaped(rawTitle),
      url,
      location: decodeJsonEscaped(rawLocation),
      department: decodeJsonEscaped(rawDepartment),
      remoteText: decodeJsonEscaped(rawType),
    });
    if (job) jobs.push(job);
  }

  return {
    jobs: dedupeByUrl(jobs),
    method: "unity_static_next_data",
    errors: jobs.length > 0 ? [] : ["no Unity positions found in static Next.js payload"],
    pageReports: [{ pageUrl: url, finalUrl: response.url, paginationMethod: "unity_static_next_data", jobCount: jobs.length, newJobCount: jobs.length, selectorsUsed: ["Unity static Next.js payload"] }],
  };
}

async function settlePage(page, url) {
  await page.goto(url, { waitUntil: "domcontentloaded", timeout: NAVIGATION_TIMEOUT_MS });
  try {
    await page.waitForLoadState("networkidle", { timeout: NETWORK_IDLE_TIMEOUT_MS });
    return { networkIdle: true };
  } catch {
    return { networkIdle: false };
  } finally {
    await page.waitForTimeout(PAGE_SETTLE_MS);
  }
}

async function extractJobsFromPage(page, company) {
  const extracted = await page.evaluate(({ companyId }) => {
    const clean = (value) => String(value || "").replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim();
    const genericTitle = /^(about|all jobs|all open positions|apply|apply now|back to jobs|benefits|career|careers|departments?|explore jobs|find your role|job|jobs|learn more|life at\b|locations?|login|open positions|open roles|privacy|read more|search|search jobs|see jobs|see open jobs|see open roles|show less|show more|skip to content|teams?|view all jobs|view all openings|view all roles|view jobs)$/i;
    const roleText = /\b(account|administrator|advisor|agent|analyst|architect|associate|backend|business|cashier|client|cloud|consultant|counsel|crew|customer|data|designer|developer|director|engineer|executive|finance|frontend|full[- ]stack|growth|intern|lead|legal|machine learning|manager|marketing|member|operations|principal|product|program|project|qa|quality|recruit|representative|research|sales|scientist|security|senior|software|specialist|staff|store|strategy|success|support|systems|technical|technician)\b/i;

    const companySelectors = {
      chipotle: ".job-list-item, [data-job-id], .job-card, .job-tile, .careers-job-listing",
      ebay: '[data-ph-id*="job"], .job-list-item, .job-card, .job-tile, li',
      fanatics: '.job-list-item, [data-job-id], .job-card, .job-tile, [class*="job" i]',
      paramount: '[data-automation="job-title"], [data-automation-id="jobTitle"], [data-automation*="job" i], .job-card, [class*="job" i]',
      salesforce: '[data-job-id], .slds-card, [class*="job-card" i], [class*="job" i]',
      sweetgreen: ".opening, .job, .job-list-item, [data-job-id], .career-card",
      unity: '[data-job-id], .job-card, .job-list-item, [class*="job" i]',
      whatnot: '[data-job-id], .job-card, .job-list-item, [class*="job" i]',
    };
    const genericSelectors = [
      companySelectors[companyId],
      '[data-testid*="job" i], [data-testid*="listing" i], [data-automation-id*="job" i], [data-test-id*="position" i]',
      '[class*="job-listing" i], [class*="job-item" i], [class*="job-card" i], [class*="job-post" i], [class*="position-card" i]',
      'a[href*="/job"], a[href*="/jobs/"], a[href*="/careers/"], a[href*="/position"], a[href*="/opening"], a[href*="/role"], a[href*="myworkdayjobs.com"], a[href*="jobs.ea.com"], a[href*="greenhouse.io"], a[href*="lever.co"], a[href*="ashbyhq.com"]',
    ].filter(Boolean);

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
      const pathText = path.replace(/[-_/]+/g, " ");

      if (/\/(?:benefits|blog|culture|events?|faqs?|how-we-hire|internships?|locations?|login|privacy|students?|teams?)\//i.test(path)) return false;
      if (/job-boards\.greenhouse\.io|boards\.greenhouse\.io|jobs\.lever\.co|myworkdayjobs\.com|workdayjobs\.com|ashbyhq\.com|jobs\.ea\.com|jobsoid\.com/i.test(host)) return true;
      if (/[?&](?:gh_jid|jobId|job_id|req(?:uisition)?(?:Id|id)?)=/i.test(url.search)) return true;
      if (/\/(?:job|jobs|position|positions|opening|openings|role|roles|jobdetail)\//i.test(path)) return true;
      if (/\/careers?\//i.test(path) && roleText.test(`${title} ${pathText}`)) return true;
      return false;
    }

    function closestContainer(element) {
      return element.closest?.('[data-job-id], [data-ph-id*="job"], [class*="job" i], li, article, tr, [role="listitem"], .slds-card') || element;
    }

    function bestTitle(container, link) {
      const values = [];
      for (const selector of [
        '[data-automation-id="jobTitle"]',
        '[data-automation="job-title"]',
        '[data-testid*="title" i]',
        '[class*="job-title" i]',
        '[class*="title" i]',
        "h1",
        "h2",
        "h3",
        "h4",
      ]) {
        for (const element of container.querySelectorAll?.(selector) || []) values.push(clean(element.innerText || element.textContent));
      }

      values.push(clean(link?.innerText || link?.textContent));
      values.push(clean(link?.getAttribute?.("aria-label")));
      values.push(clean(link?.getAttribute?.("title")));

      for (const value of values) {
        const lines = value.split(/\n| {2,}/).map(clean).filter(Boolean);
        for (const line of lines) {
          const title = line.replace(/\s*(apply now|apply|view job|learn more)$/i, "");
          if (title && title.length >= 3 && title.length <= 180 && !genericTitle.test(title)) return title;
        }
      }

      return null;
    }

    function textFrom(container, selectors) {
      for (const selector of selectors) {
        const element = container.querySelector?.(selector);
        const text = clean(element?.innerText || element?.textContent);
        if (text) return text;
      }
      return null;
    }

    function locationFor(container, title, department) {
      const explicit = textFrom(container, [
        '[data-automation-id*="location" i]',
        '[data-testid*="location" i]',
        '[class*="location" i]',
        '[class*="city" i]',
        '[class*="office" i]',
      ]);
      if (explicit && explicit !== title && explicit !== department && explicit.length <= 180) return explicit;

      const values = [...(container.querySelectorAll?.("span, p, div") || [])]
        .map((element) => clean(element.innerText || element.textContent))
        .filter((text, index, all) => {
          if (!text || all.indexOf(text) !== index || text === title || text === department || text.length > 180) return false;
          return /\b(remote|hybrid|United States|Canada|India|UK|London|New York|San Francisco|Seattle|Atlanta|Los Angeles|Toronto|Austin|Chicago|Boston|Denver|Dublin|Bangalore|Tokyo|California|CA|NY|TX|WA)\b/i.test(text);
        });

      return values[0] || null;
    }

    function departmentFor(container, title) {
      const explicit = textFrom(container, [
        '[data-automation-id*="department" i]',
        '[data-testid*="department" i]',
        '[class*="department" i]',
        '[class*="team" i]',
        '[class*="category" i]',
      ]);
      if (explicit && explicit !== title && explicit.length <= 120) return explicit;
      return null;
    }

    function jobFromLink(link) {
      const href = link.getAttribute("href");
      const url = normalize(href);
      const container = closestContainer(link);
      const title = bestTitle(container, link);
      if (!title || !url || genericTitle.test(title) || !likelyJobUrl(url, title)) return null;
      if (!roleText.test(title) && title.split(/\s+/).length < 2) return null;

      const department = departmentFor(container, title);
      const locationText = locationFor(container, title, department);
      const allText = clean(`${title} ${locationText || ""} ${department || ""} ${container.innerText || ""}`);

      return { title, url, location: locationText, department, remote: /\bremote\b/i.test(allText) };
    }

    const candidates = [];
    for (const selector of genericSelectors) {
      const elements = [];
      try {
        elements.push(...document.querySelectorAll(selector));
      } catch {
        continue;
      }

      const links = [];
      for (const element of elements) {
        if (element.matches?.("a[href]")) links.push(element);
        links.push(...(element.querySelectorAll?.("a[href]") || []));
      }

      const jobs = [];
      const seen = new Set();
      for (const link of links) {
        const job = jobFromLink(link);
        if (!job || seen.has(job.url)) continue;
        seen.add(job.url);
        jobs.push(job);
      }

      candidates.push({ selector, jobs });
    }

    const chosen = candidates.sort((a, b) => b.jobs.length - a.jobs.length)[0];
    return {
      jobs: chosen?.jobs || [],
      selectorsUsed: chosen?.jobs.length ? [chosen.selector] : [],
      selectorDiagnostics: candidates.map((candidate) => ({ selector: candidate.selector, jobCount: candidate.jobs.length })),
    };
  }, { companyId: company.id });

  return {
    ...extracted,
    jobs: extracted.jobs
      .map((job) => makeJob(company, { ...job, baseUrl: page.url() }))
      .filter(Boolean),
  };
}

function nextFromUrl(url, pageIndex) {
  const parsed = new URL(url);
  if (parsed.searchParams.has("from") || parsed.pathname.includes("search-results")) {
    parsed.searchParams.set("from", String(pageIndex * 10));
    if (!parsed.searchParams.has("s")) parsed.searchParams.set("s", "1");
    return parsed.toString();
  }
  return null;
}

async function clickMore(page) {
  const locators = [
    page.getByRole("button", { name: /load more|show more/i }),
    page.getByRole("link", { name: /^next$/i }),
    page.getByRole("button", { name: /^next$/i }),
  ];

  for (const locator of locators) {
    const count = await locator.count().catch(() => 0);
    if (!count) continue;
    const target = locator.first();
    if (!(await target.isVisible().catch(() => false))) continue;
    if (await target.isDisabled().catch(() => false)) continue;
    try {
      await target.click({ timeout: 10000 });
      await page.waitForTimeout(PAGE_SETTLE_MS);
      return true;
    } catch {
      continue;
    }
  }

  return false;
}

async function scrapePlaywright(company, context, urls, options = {}) {
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  const jobsByUrl = new Map();
  const pageReports = [];
  const errors = [];
  let settledUrl = urls[0];

  async function absorb(pageUrl, method) {
    const extracted = await extractJobsFromPage(page, company);
    let newJobCount = 0;
    for (const job of extracted.jobs) {
      if (jobsByUrl.has(job.url)) continue;
      jobsByUrl.set(job.url, job);
      newJobCount += 1;
    }
    pageReports.push({
      pageUrl,
      finalUrl: page.url(),
      paginationMethod: method,
      jobCount: extracted.jobs.length,
      newJobCount,
      selectorsUsed: extracted.selectorsUsed,
      selectorDiagnostics: extracted.selectorDiagnostics,
    });
    return newJobCount;
  }

  try {
    for (const url of urls) {
      try {
        await settlePage(page, url);
        settledUrl = page.url();
        const firstPageJobs = await absorb(url, "initial");
        if (firstPageJobs === 0) continue;

        for (let pageIndex = 1; pageIndex < MAX_PAGES; pageIndex += 1) {
          const nextUrl = nextFromUrl(settledUrl, pageIndex);
          if (!nextUrl) break;
          await settlePage(page, nextUrl);
          const newJobs = await absorb(nextUrl, "url_from");
          if (newJobs === 0) break;
        }

        if (jobsByUrl.size < 50) {
          for (let pageIndex = pageReports.length; pageIndex < MAX_PAGES; pageIndex += 1) {
            const clicked = await clickMore(page);
            if (!clicked) break;
            const newJobs = await absorb(page.url(), "button");
            if (newJobs === 0) break;
          }
        }

        if (jobsByUrl.size < 50) {
          for (let scrollIndex = 0; scrollIndex < 3 && pageReports.length < MAX_PAGES; scrollIndex += 1) {
            const before = jobsByUrl.size;
            await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
            await page.waitForTimeout(2000);
            await absorb(page.url(), "infinite_scroll");
            if (jobsByUrl.size <= before) break;
          }
        }

        break;
      } catch (error) {
        errors.push(`${url}: ${error?.message || "navigation failed"}`);
      }
    }

    return {
      jobs: dedupeByUrl([...jobsByUrl.values()]),
      careersUrl: settledUrl,
      method: options.method || "playwright_targeted",
      errors,
      pageReports,
      selectorsUsed: [...new Set(pageReports.flatMap((report) => report.selectorsUsed || []))],
    };
  } finally {
    await page.close();
  }
}

async function runApiFirst(company) {
  if (company.id === "whatnot") return scrapeWhatnotApi(company);
  if (company.id === "electronic-arts") return scrapeElectronicArtsFeed(company);
  if (company.id === "rite-aid") return scrapeRiteAidApi(company);
  if (company.id === "chipotle") {
    const greenhouse = await scrapeGreenhouseApi(company, GREENHOUSE_APIS[company.id]);
    if (greenhouse.jobs.length > 0) return greenhouse;
    const staticResult = await scrapeChipotleStatic(company);
    return { ...staticResult, errors: [...greenhouse.errors, ...staticResult.errors], pageReports: [...greenhouse.pageReports, ...staticResult.pageReports] };
  }
  if (company.id === "paramount") return scrapeParamountStatic(company);
  if (company.id === "salesforce") {
    const greenhouse = await scrapeGreenhouseApi(company, GREENHOUSE_APIS[company.id]);
    if (greenhouse.jobs.length > 0) return greenhouse;
    const staticResult = await scrapeSalesforceStatic(company);
    return { ...staticResult, errors: [...greenhouse.errors, ...staticResult.errors], pageReports: [...greenhouse.pageReports, ...staticResult.pageReports] };
  }
  if (company.id === "sweetgreen") return scrapeSweetgreenStatic(company);
  if (company.id === "unity") {
    const greenhouse = await scrapeGreenhouseApi(company, GREENHOUSE_APIS[company.id]);
    if (greenhouse.jobs.length > 0) return greenhouse;
    const staticResult = await scrapeUnityStatic(company);
    return { ...staticResult, errors: [...greenhouse.errors, ...staticResult.errors], pageReports: [...greenhouse.pageReports, ...staticResult.pageReports] };
  }
  if (company.id === "adobe" || company.id === "redfin") return scrapeWorkdayApi(company, company.careersUrl);
  if (GREENHOUSE_APIS[company.id]) return scrapeGreenhouseApi(company, GREENHOUSE_APIS[company.id]);
  return null;
}

async function scrapeCompany(company, context) {
  const apiResult = await runApiFirst(company);
  if (apiResult?.jobs?.length > 0) {
    return resultForCompany(company, apiResult, apiResult.jobs, apiResult.errors);
  }

  const urls = [
    company.careersUrl,
    ...(FALLBACK_URLS[company.id] || []),
  ].filter(Boolean);

  const playwrightResult = await scrapePlaywright(company, context, urls);
  const jobs = dedupeByUrl(playwrightResult.jobs);
  const errors = [
    ...(apiResult?.errors || []),
    ...(playwrightResult.errors || []),
  ];

  if (jobs.length === 0 && errors.length === 0) errors.push("no job listings found after targeted API and Playwright fallbacks");

  return resultForCompany(company, {
    ...playwrightResult,
    pageReports: [...(apiResult?.pageReports || []), ...(playwrightResult.pageReports || [])],
    errors,
  }, jobs, errors);
}

function resultForCompany(company, scrapeResult, jobs, errors) {
  const succeeded = jobs.length > 0;
  console.log(`${succeeded ? "✓" : "✗"} ${company.name} — ${jobs.length} jobs — ${scrapeResult.method || "targeted"}`);

  return {
    id: company.id,
    name: company.name,
    issue: company.issue,
    requestedUrl: TARGETED_COMPANIES[company.id].careersUrl,
    careersUrl: scrapeResult.careersUrl || company.careersUrl,
    finalUrl: scrapeResult.careersUrl || null,
    succeeded,
    jobCount: jobs.length,
    pagesScraped: scrapeResult.pageReports?.filter((report) => report.newJobCount > 0).length || 0,
    pagesFetched: scrapeResult.pageReports?.length || 0,
    selectorsUsed: scrapeResult.selectorsUsed || scrapeResult.pageReports?.flatMap((report) => report.selectorsUsed || []) || [],
    errors: succeeded ? errors.filter((error) => !/HTTP 404/.test(error)) : errors,
    jobs,
    pageReports: scrapeResult.pageReports || [],
  };
}

function mergeJobs(existingJobs, scrapedJobs, targetCompanyIds) {
  const byUrl = new Map();

  for (const job of existingJobs) {
    if (job?.source === SOURCE && targetCompanyIds.has(job.companyId)) continue;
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
      ats: "custom",
      atsSlug: null,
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
  const companiesById = new Map(companies.map((company) => [company.id, company]));
  const targets = Object.entries(TARGETED_COMPANIES)
    .filter(([id]) => COMPANY_IDS_FILTER.size === 0 || COMPANY_IDS_FILTER.has(id))
    .map(([id, config]) => ({
      ...companiesById.get(id),
      id,
      name: companiesById.get(id)?.name || id,
      ...config,
    }));

  const existingJobs = await readJsonIfExists(JOBS_PATH, []);
  const existingJobUrls = new Set((Array.isArray(existingJobs) ? existingJobs : [])
    .map((job) => normalizeUrl(job.url, job.url))
    .filter(Boolean));

  const browser = await chromium.launch({
    headless: true,
    args: ["--disable-http2"],
  });
  const context = await browser.newContext({
    userAgent: CHROME_UA,
    viewport: { width: 1440, height: 1200 },
    extraHTTPHeaders: {
      Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,application/json;q=0.8,*/*;q=0.7",
      "Accept-Language": "en-US,en;q=0.9",
      "Accept-Encoding": "gzip, deflate, br",
    },
  });
  const results = [];

  try {
    for (const company of targets) {
      console.log(`→ ${company.name}`);
      results.push(await scrapeCompany(company, context));
    }
  } finally {
    await context.close();
    await browser.close();
  }

  const successful = results.filter((result) => result.succeeded);
  const failed = results.filter((result) => !result.succeeded);
  const scrapedJobs = dedupeByUrl(results.flatMap((result) => result.jobs));
  const jobsAdded = scrapedJobs.filter((job) => !existingJobUrls.has(normalizeUrl(job.url, job.url))).length;
  const targetCompanyIds = new Set(targets.map((company) => company.id));
  const allJobs = mergeJobs(Array.isArray(existingJobs) ? existingJobs : [], scrapedJobs, targetCompanyIds);
  const updatedCompanies = updateCompanies(companies, successful);
  const scrapeReport = {
    generatedAt: FETCHED_AT,
    source: SOURCE,
    summary: {
      targetCompanies: targets.length,
      companiesSucceeded: successful.length,
      companiesFailed: failed.length,
      totalJobsScraped: scrapedJobs.length,
      jobsAdded,
      totalJobsInFile: allJobs.length,
    },
    companies: results.map(reportCompany),
  };

  await writeFile(JOBS_PATH, `${JSON.stringify(allJobs, null, 2)}\n`);
  await writeFile(COMPANIES_PATH, `${JSON.stringify(updatedCompanies, null, 2)}\n`);
  await appendScrapeReport(scrapeReport);

  console.log("");
  console.log("Summary");
  console.log(`Jobs added: ${jobsAdded}`);
  console.log(`Total jobs scraped: ${scrapedJobs.length}`);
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
