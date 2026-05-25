import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { chromium } from "playwright";

const COMPANIES_PATH = new URL("../data/companies.json", import.meta.url);
const JOBS_PATH = new URL("../data/jobs.json", import.meta.url);
const SCRAPE_REPORT_PATH = new URL("../data/scrape-report.json", import.meta.url);

const FETCHED_AT = new Date().toISOString();
const SOURCE = "custom";
const REQUEST_TIMEOUT_MS = 15000;
const NAVIGATION_TIMEOUT_MS = 30000;
const NETWORK_IDLE_TIMEOUT_MS = 20000;
const MAX_PAGES = 100;
const GREENHOUSE_SELECTOR = "Greenhouse API";
const WORKDAY_SELECTOR = "Workday CXS API";
const PHENOM_SELECTOR = "Yelp Phenom API";
const USER_AGENT = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

const TARGETS = [
  {
    id: "retool",
    careersUrl: "https://retool.com/careers",
    api: { type: "greenhouse", url: "https://boards-api.greenhouse.io/v1/boards/retool/jobs" },
    fallback: scrapeRetoolRendered,
  },
  {
    id: "riot-games",
    careersUrl: "https://www.riotgames.com/en/work-with-us/jobs",
    api: { type: "greenhouse", url: "https://boards-api.greenhouse.io/v1/boards/riotgames/jobs" },
    fallback: scrapeRiotRendered,
  },
  {
    id: "yelp",
    careersUrl: "https://www.yelp.careers/us/en/search-results",
    api: { type: "phenom", url: "https://www.yelp.careers/api/apply/v2/jobs?domain=yelp.careers&start=0&num=10" },
    fallback: scrapeYelpRendered,
  },
  {
    id: "doximity",
    careersUrl: "https://workat.doximity.com/",
    api: { type: "greenhouse", url: "https://boards-api.greenhouse.io/v1/boards/doximity/jobs" },
    fallback: scrapeDoximityRendered,
  },
  {
    id: "general-motors",
    careersUrl: "https://generalmotors.wd5.myworkdayjobs.com/Careers_GM",
    api: {
      type: "workday",
      url: "https://generalmotors.wd5.myworkdayjobs.com/wday/cxs/generalmotors/Careers_GM/jobs",
    },
    fallback: scrapeGeneralMotorsRendered,
  },
];

const GENERIC_TITLE_PATTERN = /^(apply|apply now|benefits|career|careers|home|jobs|learn more|life at|locations?|privacy|read more|search|search jobs|see jobs|teams?|view job|view jobs)$/i;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function cleanText(value) {
  return String(value || "")
    .replace(/\u00a0/g, " ")
    .replace(/\s+/g, " ")
    .replace(/\s+([,;:])/g, "$1")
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

function hashUrl(value) {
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

function timestampToIso(value) {
  if (!value) return null;
  const date = typeof value === "number" ? new Date(value) : new Date(String(value));
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function titleFromSlug(value) {
  const acronyms = new Map([
    ["ai", "AI"],
    ["api", "API"],
    ["ar", "AR"],
    ["ios", "iOS"],
    ["it", "IT"],
    ["ml", "ML"],
    ["qa", "QA"],
    ["sre", "SRE"],
    ["ui", "UI"],
    ["us", "US"],
    ["usa", "USA"],
  ]);

  return cleanText(value)
    .replace(/^-+|-+$/g, "")
    .split(/[-_]+/)
    .filter(Boolean)
    .map((word) => acronyms.get(word.toLowerCase()) || word.slice(0, 1).toUpperCase() + word.slice(1))
    .join(" ");
}

function departmentFromUrl(url) {
  try {
    const slug = new URL(url).pathname.split("/").filter(Boolean).at(-1) || "";
    const parts = slug.split("--").map((part) => part.replace(/^-+|-+$/g, "")).filter(Boolean);
    if (parts.length < 3) return null;
    return titleFromSlug(parts.at(-2));
  } catch {
    return null;
  }
}

function isLikelyTitle(value) {
  const text = cleanText(value);
  return text.length >= 3 && text.length <= 180 && !GENERIC_TITLE_PATTERN.test(text);
}

function makeJob(company, fields) {
  const title = cleanText(fields.title);
  const url = normalizeUrl(fields.url, fields.baseUrl || fields.url);
  if (!isLikelyTitle(title) || !url) return null;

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

async function fetchJson(url, options = {}) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    const response = await fetch(url, {
      redirect: "follow",
      ...options,
      signal: controller.signal,
      headers: {
        "Accept": "application/json,text/plain,*/*",
        "Accept-Language": "en-US,en;q=0.9",
        "User-Agent": USER_AGENT,
        ...(options.headers || {}),
      },
    });
    const text = await response.text();

    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      // Some endpoints return HTML when a JSON API is unavailable.
    }

    return {
      ok: response.ok,
      status: response.status,
      finalUrl: response.url,
      json,
      text,
      error: null,
    };
  } catch (error) {
    return {
      ok: false,
      status: null,
      finalUrl: url,
      json: null,
      text: "",
      error: error?.name === "AbortError" ? "timeout" : error?.message || "fetch failed",
    };
  } finally {
    clearTimeout(timeout);
  }
}

async function settlePage(page, url, settleMs = 3000) {
  await page.goto(url, { waitUntil: "domcontentloaded", timeout: NAVIGATION_TIMEOUT_MS });

  let networkIdle = true;
  try {
    await page.waitForLoadState("networkidle", { timeout: NETWORK_IDLE_TIMEOUT_MS });
  } catch {
    networkIdle = false;
  }

  await page.waitForTimeout(settleMs);
  return { networkIdle, url, finalUrl: page.url() };
}

function greenhouseLocation(job) {
  const locations = [];
  if (job?.location?.name) locations.push(job.location.name);

  if (Array.isArray(job?.offices)) {
    for (const office of job.offices) {
      if (office?.name && !locations.includes(office.name)) locations.push(office.name);
    }
  }

  return locations.join(" | ") || null;
}

async function scrapeGreenhouseApi(company, apiUrl) {
  const response = await fetchJson(apiUrl);
  const pageReport = {
    pageUrl: apiUrl,
    finalUrl: response.finalUrl,
    paginationMethod: "greenhouse_api",
    httpStatus: response.status,
    jobCount: 0,
    newJobCount: 0,
    selectorsUsed: [GREENHOUSE_SELECTOR],
    error: response.error,
  };

  if (!response.ok || !Array.isArray(response.json?.jobs)) {
    return {
      jobs: [],
      careersUrl: company.careersUrl,
      pagesFetched: 1,
      pagesScraped: 0,
      selectorsUsed: [GREENHOUSE_SELECTOR],
      pageReports: [pageReport],
      errors: [`${apiUrl}: ${response.error || `HTTP ${response.status}`}`],
      method: "greenhouse_api",
    };
  }

  const jobs = response.json.jobs
    .map((job) => makeJob(company, {
      title: job.title,
      url: job.absolute_url,
      location: greenhouseLocation(job),
      department: Array.isArray(job.departments)
        ? job.departments.map((department) => department?.name).filter(Boolean).join(" | ")
        : null,
      postedAt: job.updated_at,
    }))
    .filter(Boolean);
  const deduped = dedupeByUrl(jobs);

  return {
    jobs: deduped,
    careersUrl: company.careersUrl,
    pagesFetched: 1,
    pagesScraped: deduped.length > 0 ? 1 : 0,
    selectorsUsed: [GREENHOUSE_SELECTOR],
    pageReports: [{ ...pageReport, jobCount: jobs.length, newJobCount: deduped.length }],
    errors: [],
    method: "greenhouse_api",
  };
}

function phenomJobsFromJson(company, json) {
  const candidates = [
    json?.positions,
    json?.jobs,
    json?.data?.jobs,
    json?.data?.positions,
    json?.searchResults,
    json?.results,
  ].filter(Array.isArray);

  const postings = candidates[0] || [];

  return postings
    .map((posting) => {
      const title = posting.title || posting.name || posting.jobTitle || posting.posting_name;
      const id = posting.id || posting.jobId || posting.jobSeqNo || posting.refNumber || posting.reqId;
      const url = posting.canonicalPositionUrl
        || posting.positionUrl
        || posting.jobUrl
        || posting.url
        || (id && title ? `https://www.yelp.careers/us/en/job/${id}/${slugify(title)}` : null);
      const locations = Array.isArray(posting.locations)
        ? posting.locations.map((location) => cleanText(location?.name || location)).filter(Boolean).join(" | ")
        : posting.location || posting.locationName || posting.cityState;

      return makeJob(company, {
        title,
        url,
        location: locations,
        department: posting.department || posting.category || posting.jobCategory,
        postedAt: posting.postedDate || posting.createdDate || posting.t_create,
      });
    })
    .filter(Boolean);
}

async function scrapeYelpApi(company, apiUrl) {
  const jobs = [];
  const pageReports = [];
  const errors = [];

  for (let start = 0; start < MAX_PAGES * 10; start += 10) {
    const url = new URL(apiUrl);
    url.searchParams.set("start", String(start));
    url.searchParams.set("num", "10");

    const response = await fetchJson(url.toString(), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Referer": company.careersUrl,
      },
      body: JSON.stringify({}),
    });
    const pageJobs = response.json ? phenomJobsFromJson(company, response.json) : [];

    pageReports.push({
      pageUrl: url.toString(),
      finalUrl: response.finalUrl,
      paginationMethod: "phenom_api_start",
      httpStatus: response.status,
      jobCount: pageJobs.length,
      newJobCount: pageJobs.length,
      selectorsUsed: [PHENOM_SELECTOR],
      error: response.error,
    });

    if (!response.ok || !response.json) {
      errors.push(`${url}: ${response.error || `HTTP ${response.status}; non-JSON response`}`);
      break;
    }

    jobs.push(...pageJobs);
    if (pageJobs.length < 10) break;
  }

  const deduped = dedupeByUrl(jobs);

  return {
    jobs: deduped,
    careersUrl: company.careersUrl,
    pagesFetched: pageReports.length,
    pagesScraped: pageReports.filter((report) => report.jobCount > 0).length,
    selectorsUsed: [PHENOM_SELECTOR],
    pageReports,
    errors,
    method: "phenom_api",
  };
}

function workdayJobUrl(externalPath) {
  const path = String(externalPath || "").startsWith("/")
    ? String(externalPath)
    : `/${externalPath}`;
  return normalizeUrl(`https://generalmotors.wd5.myworkdayjobs.com/en-US/Careers_GM${path}`);
}

async function scrapeWorkdayApi(company, apiUrl) {
  const jobs = [];
  const pageReports = [];
  const errors = [];
  let total = null;

  for (let offset = 0; offset < 2000; offset += 20) {
    const response = await fetchJson(apiUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Referer": company.careersUrl,
      },
      body: JSON.stringify({ limit: 20, offset, searchText: "" }),
    });
    const postings = Array.isArray(response.json?.jobPostings) ? response.json.jobPostings : [];
    const responseTotal = Number(response.json?.total);
    if (Number.isFinite(responseTotal) && responseTotal > 0) total = responseTotal;

    pageReports.push({
      pageUrl: apiUrl,
      finalUrl: response.finalUrl,
      paginationMethod: "workday_offset",
      offset,
      httpStatus: response.status,
      total,
      jobCount: postings.length,
      newJobCount: postings.length,
      selectorsUsed: [WORKDAY_SELECTOR],
      error: response.error,
    });

    if (!response.ok || !response.json) {
      errors.push(`${apiUrl} offset ${offset}: ${response.error || `HTTP ${response.status}`}`);
      break;
    }

    for (const posting of postings) {
      const job = makeJob(company, {
        title: posting.title,
        url: workdayJobUrl(posting.externalPath),
        location: posting.locationsText,
        department: null,
        postedAt: posting.postedOn || posting.startDate,
      });
      if (job) jobs.push(job);
    }

    if (postings.length === 0) break;
    if (total !== null && offset + postings.length >= total) break;
  }

  const deduped = dedupeByUrl(jobs);

  return {
    jobs: deduped,
    careersUrl: company.careersUrl,
    pagesFetched: pageReports.length,
    pagesScraped: pageReports.filter((report) => report.jobCount > 0).length,
    selectorsUsed: [WORKDAY_SELECTOR],
    pageReports,
    errors,
    method: "workday_api",
    totalAvailable: total,
  };
}

async function extractRetoolJobs(page, company) {
  const rawJobs = await page.evaluate(() => {
    const clean = (value) => String(value || "").replace(/\s+/g, " ").trim();
    const selectors = 'li:has(a[href]), tr:has(a[href]), article:has(a[href]), [role="listitem"]:has(a[href])';

    return [...document.querySelectorAll(selectors)]
      .map((element) => {
        const link = element.querySelector('a[href*="/careers/"], a[href*="/jobs/"], a[href*="/job/"], a[href*="/opening"]') || element.querySelector("a[href]");
        if (!link) return null;

        const textParts = [...link.querySelectorAll("p, h2, h3")]
          .map((node) => clean(node.innerText || node.textContent))
          .filter(Boolean);
        const title = textParts[0];
        const location = textParts.find((text) => text !== title && /(remote|united states|united kingdom|canada|india|singapore|france|germany)/i.test(text));

        return {
          title: title || clean(link.innerText || link.textContent),
          url: link.href,
          location,
        };
      })
      .filter(Boolean)
      .filter((job) => /\/(?:careers|jobs|job|opening)\//i.test(new URL(job.url).pathname));
  });

  return rawJobs
    .map((job) => makeJob(company, {
      ...job,
      department: departmentFromUrl(job.url),
      baseUrl: page.url(),
    }))
    .filter(Boolean);
}

async function scrapeRetoolRendered(context, company) {
  const page = await context.newPage();

  try {
    const settleInfo = await settlePage(page, company.careersUrl, 3000);
    const jobs = dedupeByUrl(await extractRetoolJobs(page, company));

    return {
      jobs,
      careersUrl: company.careersUrl,
      pagesFetched: 1,
      pagesScraped: jobs.length > 0 ? 1 : 0,
      selectorsUsed: ['li:has(a[href]), tr:has(a[href]), article:has(a[href]), [role="listitem"]:has(a[href])'],
      pageReports: [{
        pageUrl: company.careersUrl,
        finalUrl: page.url(),
        paginationMethod: "single_page",
        jobCount: jobs.length,
        newJobCount: jobs.length,
        selectorsUsed: ['li:has(a[href]), tr:has(a[href]), article:has(a[href]), [role="listitem"]:has(a[href])'],
        settleInfo,
      }],
      errors: jobs.length > 0 ? [] : ["no rendered Retool jobs found"],
      method: "playwright_rendered",
    };
  } finally {
    await page.close();
  }
}

async function extractRiotJobs(page, company) {
  const rawJobs = await page.evaluate(() => {
    const clean = (value) => String(value || "").replace(/\s+/g, " ").trim();
    const selector = 'li:has(a[href]), [role="listitem"]:has(a[href]), .job-item, .opening';

    return [...document.querySelectorAll(selector)]
      .map((element) => {
        const link = element.querySelector('a[href*="/jobs/"], a[href*="/work-with-us/"], a[href*="/j/"]') || element.querySelector("a[href]");
        if (!link) return null;
        const titleNode = element.querySelector(".job-title, h2, h3") || link;

        return {
          title: clean(titleNode.innerText || titleNode.textContent),
          url: link.href,
          location: clean(element.querySelector('[class*="location" i]')?.innerText),
          department: clean(element.querySelector('[class*="department" i], [class*="discipline" i]')?.innerText),
          remoteText: clean(element.innerText || element.textContent),
        };
      })
      .filter(Boolean)
      .filter((job) => /\/(?:jobs|work-with-us|j)\//i.test(new URL(job.url).pathname));
  });

  return rawJobs.map((job) => makeJob(company, { ...job, baseUrl: page.url() })).filter(Boolean);
}

async function scrapeRiotRendered(context, company) {
  const page = await context.newPage();
  const jobsByUrl = new Map();
  const pageReports = [];
  const selectorsUsed = ['li:has(a[href]), [role="listitem"]:has(a[href]), .job-item, .opening'];
  let pagesFetched = 0;

  try {
    async function absorb(url, method) {
      const settleInfo = await settlePage(page, url, 3000);
      pagesFetched += 1;
      const jobs = await extractRiotJobs(page, company);
      let newJobCount = 0;

      for (const job of jobs) {
        if (jobsByUrl.has(job.url)) continue;
        jobsByUrl.set(job.url, job);
        newJobCount += 1;
      }

      pageReports.push({
        pageUrl: url,
        finalUrl: page.url(),
        paginationMethod: method,
        jobCount: jobs.length,
        newJobCount,
        selectorsUsed,
        settleInfo,
      });

      return newJobCount;
    }

    await absorb(company.careersUrl, "initial");

    for (let pageIndex = 2; pageIndex <= MAX_PAGES; pageIndex += 1) {
      const clicked = await clickButton(page, /load more|show more/i);
      if (!clicked) break;
      await sleep(3000);
      const jobs = await extractRiotJobs(page, company);
      let newJobCount = 0;

      for (const job of jobs) {
        if (jobsByUrl.has(job.url)) continue;
        jobsByUrl.set(job.url, job);
        newJobCount += 1;
      }

      pageReports.push({
        pageUrl: page.url(),
        finalUrl: page.url(),
        paginationMethod: "load_more",
        jobCount: jobs.length,
        newJobCount,
        selectorsUsed,
      });
      pagesFetched += 1;

      if (newJobCount === 0) break;
    }

    if (jobsByUrl.size === 0) {
      for (let pageIndex = 2; pageIndex <= 10; pageIndex += 1) {
        const pageUrl = new URL(company.careersUrl);
        pageUrl.searchParams.set("page", String(pageIndex));
        const newJobCount = await absorb(pageUrl.toString(), "?page=");
        if (newJobCount === 0) break;
      }
    }

    const jobs = [...jobsByUrl.values()];

    return {
      jobs,
      careersUrl: company.careersUrl,
      pagesFetched,
      pagesScraped: pageReports.filter((report) => report.newJobCount > 0).length,
      selectorsUsed,
      pageReports,
      errors: jobs.length > 0 ? [] : ["no rendered Riot jobs found"],
      method: "playwright_rendered",
    };
  } finally {
    await page.close();
  }
}

async function extractYelpJobs(page, company) {
  const rawJobs = await page.evaluate(() => {
    const clean = (value) => String(value || "").replace(/\s+/g, " ").trim();

    return [...document.querySelectorAll('.jobs-list-item, .job-listing, li:has(a[href*="/job/"]), .careers-job-card')]
      .map((element) => {
        const link = element.querySelector('a[href*="/job/"]');
        if (!link) return null;

        const locations = [...element.querySelectorAll('[data-ph-at-id="job-multi-location-item"], .location')]
          .map((node) => clean(node.innerText || node.textContent))
          .filter(Boolean);
        const department = clean(element.querySelector(".job-category")?.innerText).replace(/^Category\s+/i, "")
          || clean(element.querySelector(".category_raw")?.innerText).replace(/\s+-\s+Multi Location$/i, "");

        return {
          title: clean(link.innerText || link.textContent),
          url: link.href,
          location: locations.slice(0, 12).join(" | "),
          department,
          remoteText: clean(element.innerText || element.textContent),
        };
      })
      .filter(Boolean);
  });

  return rawJobs.map((job) => makeJob(company, { ...job, baseUrl: page.url() })).filter(Boolean);
}

async function scrapeYelpRendered(context, company) {
  const page = await context.newPage();
  const jobsByUrl = new Map();
  const pageReports = [];
  const selectorsUsed = ['[data-ph-id]', ".job-listing", 'li:has(a[href*="/job/"])', ".careers-job-card"];
  let totalAvailable = null;

  try {
    for (let start = 0; start < MAX_PAGES * 10; start += 10) {
      const pageUrl = new URL(company.careersUrl);
      if (start > 0) {
        pageUrl.searchParams.set("from", String(start));
        pageUrl.searchParams.set("s", "1");
      }

      const settleInfo = await settlePage(page, pageUrl.toString(), 3000);
      const bodyText = await page.locator("body").innerText({ timeout: 5000 }).catch(() => "");
      const totalMatch = bodyText.match(/\b(\d+)\s+Results\b/i);
      if (totalMatch) totalAvailable = Number(totalMatch[1]);

      const pageJobs = await extractYelpJobs(page, company);
      let newJobCount = 0;

      for (const job of pageJobs) {
        if (jobsByUrl.has(job.url)) continue;
        jobsByUrl.set(job.url, job);
        newJobCount += 1;
      }

      pageReports.push({
        pageUrl: pageUrl.toString(),
        finalUrl: page.url(),
        paginationMethod: start === 0 ? "initial" : "?from=",
        offset: start,
        totalAvailable,
        jobCount: pageJobs.length,
        newJobCount,
        selectorsUsed,
        settleInfo,
      });

      if (pageJobs.length === 0) break;
      if (totalAvailable !== null && jobsByUrl.size >= totalAvailable) break;
      if (start > 0 && newJobCount === 0) break;
    }

    const jobs = [...jobsByUrl.values()];

    return {
      jobs,
      careersUrl: company.careersUrl,
      pagesFetched: pageReports.length,
      pagesScraped: pageReports.filter((report) => report.newJobCount > 0).length,
      totalAvailable,
      selectorsUsed,
      pageReports,
      errors: jobs.length > 0 ? [] : ["no rendered Yelp jobs found"],
      method: "playwright_rendered",
    };
  } finally {
    await page.close();
  }
}

async function scrapeDoximityRendered(context, company) {
  const page = await context.newPage();
  const jobsByUrl = new Map();
  const pageReports = [];
  const selectorsUsed = ['a[href*="/job"]', 'a[href*="/jobs/"]', 'a[href*="/career"]', 'a[href*="/position"]', 'a[href*="/opening"]', 'a[href*="/posting"]', 'a[href*="/role"]'];

  try {
    for (let pageIndex = 1; pageIndex <= 10; pageIndex += 1) {
      const url = new URL(company.careersUrl);
      if (pageIndex > 1) url.searchParams.set("page", String(pageIndex));

      const settleInfo = await settlePage(page, url.toString(), 3000);
      const pageJobs = await extractLinkJobs(page, company, selectorsUsed.join(", "));
      let newJobCount = 0;

      for (const job of pageJobs) {
        if (jobsByUrl.has(job.url)) continue;
        jobsByUrl.set(job.url, job);
        newJobCount += 1;
      }

      pageReports.push({
        pageUrl: url.toString(),
        finalUrl: page.url(),
        paginationMethod: pageIndex === 1 ? "initial" : "?page=",
        jobCount: pageJobs.length,
        newJobCount,
        selectorsUsed,
        settleInfo,
      });

      if (pageIndex > 1 && newJobCount === 0) break;
      const clicked = await clickButton(page, /next/i);
      if (!clicked) break;
      await sleep(3000);
    }

    const jobs = [...jobsByUrl.values()];

    return {
      jobs,
      careersUrl: company.careersUrl,
      pagesFetched: pageReports.length,
      pagesScraped: pageReports.filter((report) => report.newJobCount > 0).length,
      selectorsUsed,
      pageReports,
      errors: jobs.length > 0 ? [] : ["no rendered Doximity jobs found"],
      method: "playwright_rendered",
    };
  } finally {
    await page.close();
  }
}

async function scrapeGeneralMotorsRendered(context, company) {
  const page = await context.newPage();
  const selectorsUsed = ['[data-automation-id="jobTitle"]', ".gwt-Anchor", "a[data-automation-id]"];

  try {
    const settleInfo = await settlePage(page, company.careersUrl, 5000);
    const jobs = await extractLinkJobs(page, company, selectorsUsed.join(", "));

    return {
      jobs,
      careersUrl: company.careersUrl,
      pagesFetched: 1,
      pagesScraped: jobs.length > 0 ? 1 : 0,
      selectorsUsed,
      pageReports: [{
        pageUrl: company.careersUrl,
        finalUrl: page.url(),
        paginationMethod: "single_page",
        jobCount: jobs.length,
        newJobCount: jobs.length,
        selectorsUsed,
        settleInfo,
      }],
      errors: jobs.length > 0 ? [] : ["no rendered General Motors jobs found"],
      method: "playwright_rendered",
    };
  } finally {
    await page.close();
  }
}

async function extractLinkJobs(page, company, selector) {
  const rawJobs = await page.evaluate((selector) => {
    const clean = (value) => String(value || "").replace(/\s+/g, " ").trim();
    const elements = [...document.querySelectorAll(selector)];

    return elements
      .map((element) => {
        const link = element.matches("a[href]") ? element : element.closest("a[href]") || element.querySelector("a[href]");
        if (!link) return null;

        const container = link.closest('[data-automation-id*="job" i], li, tr, article, [role="listitem"], [class*="job" i]') || link;
        const title = clean(element.innerText || element.textContent || link.innerText || link.textContent);
        const location = clean(container.querySelector('[data-automation-id*="location" i], [class*="location" i]')?.innerText);
        const department = clean(container.querySelector('[data-automation-id*="department" i], [class*="department" i], [class*="team" i]')?.innerText);

        return {
          title,
          url: link.href,
          location,
          department,
          remoteText: clean(container.innerText || container.textContent),
        };
      })
      .filter(Boolean);
  }, selector);

  return dedupeByUrl(rawJobs.map((job) => makeJob(company, { ...job, baseUrl: page.url() })).filter(Boolean));
}

async function clickButton(page, pattern) {
  const buttons = [
    page.getByRole("button", { name: pattern }),
    page.getByRole("link", { name: pattern }),
  ];

  for (const locator of buttons) {
    const count = await locator.count().catch(() => 0);
    if (count === 0) continue;

    const button = locator.first();
    if (!(await button.isVisible().catch(() => false))) continue;
    if (await button.isDisabled().catch(() => false)) continue;

    try {
      await button.click({ timeout: 10000 });
      return true;
    } catch {
      // Try the next matching control.
    }
  }

  return false;
}

async function scrapeApi(target, company) {
  if (target.api.type === "greenhouse") return scrapeGreenhouseApi(company, target.api.url);
  if (target.api.type === "phenom") return scrapeYelpApi(company, target.api.url);
  if (target.api.type === "workday") return scrapeWorkdayApi(company, target.api.url);
  return null;
}

function withResultMetadata(target, company, result, apiResult = null) {
  const jobs = dedupeByUrl(result.jobs || []);
  const succeeded = jobs.length > 0;
  const errors = succeeded ? result.errors || [] : (result.errors?.length ? result.errors : ["0 jobs found"]);

  console.log(`${succeeded ? "✓" : "✗"} ${company.name} — ${formatNumber(jobs.length)} jobs${succeeded ? "" : " found"}`);

  return {
    id: company.id,
    name: company.name,
    source: SOURCE,
    method: result.method,
    succeeded,
    jobCount: jobs.length,
    pagesFetched: result.pagesFetched || 0,
    pagesScraped: result.pagesScraped || 0,
    totalAvailable: result.totalAvailable ?? null,
    careersUrl: result.careersUrl || target.careersUrl,
    requestedUrl: target.careersUrl,
    selectorsUsed: result.selectorsUsed || [],
    errors,
    apiAttempt: apiResult && apiResult !== result ? {
      method: apiResult.method,
      jobCount: apiResult.jobs?.length || 0,
      errors: apiResult.errors || [],
      pageReports: apiResult.pageReports || [],
    } : null,
    pageReports: result.pageReports || [],
    jobs,
  };
}

async function scrapeCompany(context, target, companyFromFile) {
  const company = {
    ...companyFromFile,
    id: target.id,
    name: companyFromFile?.name || target.id,
    careersUrl: target.careersUrl,
  };

  const apiResult = await scrapeApi(target, company);
  if (apiResult?.jobs?.length > 0) {
    return withResultMetadata(target, company, apiResult);
  }

  const renderedResult = await target.fallback(context, company);
  const mergedResult = {
    ...renderedResult,
    errors: [...(apiResult?.errors || []), ...(renderedResult.errors || [])],
    pageReports: [...(apiResult?.pageReports || []), ...(renderedResult.pageReports || [])],
    pagesFetched: (apiResult?.pagesFetched || 0) + (renderedResult.pagesFetched || 0),
    pagesScraped: (apiResult?.pagesScraped || 0) + (renderedResult.pagesScraped || 0),
  };

  return withResultMetadata(target, company, mergedResult, apiResult);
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
  const existingJobs = await readJsonIfExists(JOBS_PATH, []);
  const existingJobList = Array.isArray(existingJobs) ? existingJobs : [];

  const browser = await chromium.launch({
    headless: true,
    args: ["--disable-http2", "--no-sandbox", "--disable-blink-features=AutomationControlled"],
  });
  const context = await browser.newContext({
    userAgent: USER_AGENT,
    viewport: { width: 1440, height: 900 },
  });
  const results = [];

  try {
    for (const target of TARGETS) {
      results.push(await scrapeCompany(context, target, companiesById.get(target.id)));
    }
  } finally {
    await context.close();
    await browser.close();
  }

  const successful = results.filter((result) => result.succeeded);
  const failed = results.filter((result) => !result.succeeded);
  const scrapedJobs = dedupeByUrl(successful.flatMap((result) => result.jobs));
  const targetCompanyIds = new Set(TARGETS.map((target) => target.id));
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
    source: "investigation_medium",
    summary: {
      targetCompanies: TARGETS.length,
      companiesSucceeded: successful.length,
      companiesFailed: failed.length,
      totalJobsScraped: scrapedJobs.length,
      totalNewJobsAdded: addedJobs.length,
      totalJobsInFile: allJobs.length,
    },
    companies: results.map(reportCompany),
  };

  await writeFile(JOBS_PATH, `${JSON.stringify(allJobs, null, 2)}\n`);
  await writeFile(COMPANIES_PATH, `${JSON.stringify(updatedCompanies, null, 2)}\n`);
  await appendScrapeReport(runReport);

  console.log("");
  console.log("Summary");
  console.log(`Succeeded: ${successful.length}`);
  console.log(`Failed: ${failed.length}`);
  console.log(`Total new jobs: ${addedJobs.length}`);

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
