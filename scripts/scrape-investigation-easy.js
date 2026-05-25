import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import * as cheerio from "cheerio";
import { chromium } from "playwright";

const COMPANIES_PATH = new URL("../data/companies.json", import.meta.url);
const JOBS_PATH = new URL("../data/jobs.json", import.meta.url);
const SCRAPE_REPORT_PATH = new URL("../data/scrape-report.json", import.meta.url);

const FETCHED_AT = new Date().toISOString();
const SOURCE = "investigation_easy";
const REQUEST_TIMEOUT_MS = 15_000;
const RETRY_DELAY_MS = 2_000;
const COMPANY_DELAY_MS = 500;
const WORKDAY_PAGE_SIZE = 20;
const WORKDAY_MAX_JOBS = 2_000;
const WAYMO_MAX_PAGES = 30;
const USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36";

const COMPANY_IDS_FILTER = new Set(
  (process.env.COMPANY_IDS || "")
    .split(",")
    .map((id) => id.trim())
    .filter(Boolean),
);

const TARGETS = [
  {
    id: "runway",
    ats: "ashby",
    atsSlug: "runway-ml",
    careersUrl: "https://jobs.ashbyhq.com/runway-ml",
    scrape: scrapeAshbyTarget,
  },
  {
    id: "harvey",
    ats: "custom",
    atsSlug: null,
    careersUrl: "https://www.harvey.ai/company#company-careers",
    endpoint: "https://www.harvey.ai/api/ashby/jobs",
    scrape: scrapeAshbyJsonEndpoint,
  },
  {
    id: "espn",
    ats: "custom",
    atsSlug: null,
    careersUrl: "https://jobs.disneycareers.com/espn",
    endpoint: "https://jobs.disneycareers.com/search-jobs?acm=1924,8221760,8221792,8260176,1966,8221632,8204400,74515",
    scrape: scrapeEspn,
  },
  {
    id: "stats-perform",
    ats: "teamtailor",
    atsSlug: "statsperform",
    careersUrl: "https://statsperform.teamtailor.com/jobs",
    endpoints: [
      "https://career.statsperform.com/api/jobs.json",
      "https://statsperform.teamtailor.com/jobs.json",
    ],
    scrape: scrapeTeamtailor,
  },
  {
    id: "whoop",
    ats: "lever",
    atsSlug: "whoop",
    careersUrl: "https://jobs.lever.co/whoop",
    scrape: scrapeLeverTarget,
  },
  {
    id: "waymo",
    ats: "custom",
    atsSlug: null,
    careersUrl: "https://careers.withwaymo.com/jobs/search",
    endpoint: "https://careers.withwaymo.com/jobs/search",
    scrape: scrapeWaymo,
  },
  {
    id: "toyota-research-institute",
    ats: "lever",
    atsSlug: "tri",
    requestedAtsSlug: "v0",
    careersUrl: "https://jobs.lever.co/tri",
    scrape: scrapeLeverTarget,
  },
  {
    id: "khan-academy",
    ats: "greenhouse",
    atsSlug: "khanacademy",
    careersUrl: "https://job-boards.greenhouse.io/khanacademy",
    scrape: scrapeGreenhouseTarget,
  },
  {
    id: "arcadia",
    ats: "greenhouse",
    atsSlug: "arcadiacareers",
    careersUrl: "https://job-boards.greenhouse.io/arcadiacareers",
    scrape: scrapeGreenhouseTarget,
  },
  {
    id: "spacex",
    ats: "custom",
    atsSlug: null,
    careersUrl: "https://www.spacex.com/careers",
    endpoint: "https://sxcontent9668.azureedge.us/cms-assets/job_posts_new.json",
    scrape: scrapeSpaceX,
  },
  {
    id: "genentech",
    ats: "workday",
    atsSlug: "roche/ROG-A2O-GENE",
    careersUrl: "https://roche.wd3.myworkdayjobs.com/en-US/ROG-A2O-GENE",
    workday: {
      tenant: "roche",
      site: "ROG-A2O-GENE",
      wd: "wd3",
    },
    scrape: scrapeWorkdayTarget,
  },
];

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
    .replace(/\\u0026/gi, "&")
    .replace(/\\\//g, "/")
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

function hashUrl(value) {
  return createHash("sha1").update(String(value)).digest("hex").slice(0, 10);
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
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function readJsonIfExists(path, fallback) {
  return readFile(path, "utf8")
    .then((text) => JSON.parse(text))
    .catch((error) => {
      if (error?.code === "ENOENT") return fallback;
      throw error;
    });
}

async function fetchText(url, options = {}) {
  let last = null;

  for (let attempt = 0; attempt < 2; attempt += 1) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

    try {
      const response = await fetch(url, {
        method: options.method || "GET",
        redirect: "follow",
        signal: controller.signal,
        headers: {
          "Accept": options.accept || "application/json,text/html;q=0.9,*/*;q=0.8",
          "User-Agent": USER_AGENT,
          ...options.headers,
        },
        body: options.body,
      });
      const text = await response.text();
      clearTimeout(timeout);

      last = {
        ok: response.ok,
        status: response.status,
        finalUrl: response.url,
        contentType: response.headers.get("content-type"),
        text,
        attempts: attempt + 1,
        error: response.ok ? null : `HTTP ${response.status}`,
      };

      if ((response.status === 429 || response.status >= 500) && attempt === 0) {
        await sleep(RETRY_DELAY_MS);
        continue;
      }

      return last;
    } catch (error) {
      clearTimeout(timeout);
      last = {
        ok: false,
        status: null,
        finalUrl: url,
        contentType: null,
        text: "",
        attempts: attempt + 1,
        error: error?.name === "AbortError" ? "timeout" : error?.message || "fetch failed",
      };
    }
  }

  return last;
}

async function fetchJson(url, options = {}) {
  const response = await fetchText(url, {
    ...options,
    accept: options.accept || "application/json,*/*;q=0.8",
  });

  if (!response.ok) return { ...response, json: null };

  try {
    return { ...response, json: JSON.parse(response.text) };
  } catch {
    return { ...response, ok: false, json: null, error: "invalid JSON response" };
  }
}

function makeJob(company, source, fields) {
  const title = cleanText(fields.title);
  const url = normalizeUrl(fields.url, fields.baseUrl || fields.url);
  if (!title || !url) return null;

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
  const byUrl = new Map();

  for (const job of jobs) {
    const key = normalizeUrl(job?.url, job?.url);
    if (!key || byUrl.has(key)) continue;
    byUrl.set(key, job);
  }

  return [...byUrl.values()];
}

function ashbyLocation(job) {
  const location = cleanText(job.location || job.locationName);
  const secondaryLocations = Array.isArray(job.secondaryLocations)
    ? job.secondaryLocations.map((item) => cleanText(item.location || item.locationName || item.name)).filter(Boolean)
    : [];
  const locations = [location, ...secondaryLocations].filter(Boolean);
  const joined = [...new Set(locations)].join("; ");

  if (/remote/i.test(joined)) return joined;
  if (job.isRemote === true || /remote/i.test(job.workplaceType)) {
    return [joined, "Remote"].filter(Boolean).join(" - ");
  }

  return joined;
}

function parseAshbyJobs(company, json, slug, source = "ashby") {
  const postings = Array.isArray(json?.jobs)
    ? json.jobs
    : Array.isArray(json?.jobPostings)
      ? json.jobPostings
      : json?.jobBoard?.jobPostings;

  if (!Array.isArray(postings)) return null;

  return postings
    .filter((job) => job.isListed !== false && job.jobPostingState !== "Archived")
    .map((job) => makeJob(company, source, {
      title: job.title,
      url: job.jobUrl || job.externalLink || `https://jobs.ashbyhq.com/${encodeURIComponent(slug)}/${job.id}`,
      location: ashbyLocation(job),
      department: job.department || job.departmentName || job.team || job.teamName,
      postedAt: job.publishedAt || job.publishedDate || job.updatedAt || job.createdAt,
      remote: job.isRemote === true,
      remoteText: job.workplaceType,
    }))
    .filter(Boolean);
}

function greenhouseEndpoint(slug) {
  return `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(slug)}/jobs?content=true`;
}

function parseGreenhouseJobs(company, json) {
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

function leverEndpoint(slug) {
  return `https://api.lever.co/v0/postings/${encodeURIComponent(slug)}?mode=json`;
}

function parseLeverJobs(company, json) {
  if (!Array.isArray(json)) return null;

  return json
    .flatMap((item) => Array.isArray(item.postings) ? item.postings : [item])
    .map((job) => makeJob(company, "lever", {
      title: job.text,
      url: job.hostedUrl,
      location: job.categories?.location,
      department: job.categories?.department || job.categories?.team,
      postedAt: job.createdAt,
    }))
    .filter(Boolean);
}

async function scrapeGreenhouseTarget(company, target) {
  const endpoint = greenhouseEndpoint(target.atsSlug);
  const response = await fetchJson(endpoint);
  const jobs = response.ok ? parseGreenhouseJobs(company, response.json) : null;

  return resultForTarget(company, target, {
    endpoint,
    careersUrl: target.careersUrl,
    ats: "greenhouse",
    atsSlug: target.atsSlug,
    jobs: jobs || [],
    succeeded: Array.isArray(jobs),
    attempts: [attemptFor(endpoint, response, Array.isArray(jobs), jobs?.length || 0)],
    errors: Array.isArray(jobs) ? [] : [response.error || "invalid Greenhouse response"],
  });
}

async function scrapeAshbyTarget(company, target) {
  const endpoints = [
    `https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(target.atsSlug)}`,
    `https://jobs.ashbyhq.com/api/non-user-facing/posting-group/job-postings?organizationHostedJobsPageName=${encodeURIComponent(target.atsSlug)}`,
  ];
  const attempts = [];

  for (const endpoint of endpoints) {
    const response = await fetchJson(endpoint);
    const jobs = response.ok ? parseAshbyJobs(company, response.json, target.atsSlug, "ashby") : null;
    const succeeded = Array.isArray(jobs);
    attempts.push(attemptFor(endpoint, response, succeeded, jobs?.length || 0));

    if (succeeded) {
      return resultForTarget(company, target, {
        endpoint,
        careersUrl: target.careersUrl,
        ats: "ashby",
        atsSlug: target.atsSlug,
        jobs,
        succeeded: true,
        attempts,
        errors: [],
      });
    }
  }

  return failedResult(company, target, attempts, "invalid Ashby response");
}

async function scrapeAshbyJsonEndpoint(company, target) {
  const response = await fetchJson(target.endpoint);
  const jobs = response.ok ? parseAshbyJobs(company, response.json, company.id, "custom") : null;
  const succeeded = Array.isArray(jobs);

  return resultForTarget(company, target, {
    endpoint: target.endpoint,
    careersUrl: target.careersUrl,
    ats: target.ats,
    atsSlug: target.atsSlug,
    jobs: jobs || [],
    succeeded,
    attempts: [attemptFor(target.endpoint, response, succeeded, jobs?.length || 0)],
    errors: succeeded ? [] : [response.error || "invalid first-party Ashby JSON response"],
  });
}

function parseDisneyJobs(company, html, endpoint) {
  const $ = cheerio.load(html);
  const jobs = [];

  $("[data-job-id]").each((_, element) => {
    const link = $(element);
    const row = link.closest("tr");
    const title = cleanText(link.find("h2").first().text() || link.text());
    const url = normalizeUrl(link.attr("href"), "https://jobs.disneycareers.com");
    const location = cleanText(row.find(".job-location").first().text());
    const department = cleanText(row.find(".job-brand").first().text());
    const postedAt = cleanText(row.find(".job-date-posted").first().text());

    const job = makeJob(company, "custom", {
      title,
      url,
      location,
      department,
      postedAt,
      baseUrl: endpoint,
    });
    if (job) jobs.push(job);
  });

  return dedupeByUrl(jobs);
}

async function scrapeEspn(company, target) {
  const response = await fetchText(target.endpoint, { accept: "text/html,application/xhtml+xml" });
  const jobs = response.ok ? parseDisneyJobs(company, response.text, target.endpoint) : [];
  const succeeded = response.ok && jobs.length > 0;

  return resultForTarget(company, target, {
    endpoint: target.endpoint,
    careersUrl: target.careersUrl,
    ats: "custom",
    atsSlug: null,
    jobs,
    succeeded,
    attempts: [attemptFor(target.endpoint, response, succeeded, jobs.length)],
    errors: succeeded ? [] : [response.error || "no Disney jobs found in HTML response"],
  });
}

function locationFromJobPosting(jobPosting) {
  const locations = Array.isArray(jobPosting?.jobLocation) ? jobPosting.jobLocation : [jobPosting?.jobLocation].filter(Boolean);

  return locations
    .map((location) => {
      const address = location?.address || {};
      return [
        address.addressLocality,
        address.addressRegion,
        address.addressCountry,
      ].map(cleanText).filter(Boolean).join(", ");
    })
    .filter(Boolean)
    .join("; ");
}

function parseTeamtailorJobs(company, json) {
  if (!Array.isArray(json?.items)) return null;

  return json.items
    .map((item) => makeJob(company, "teamtailor", {
      title: item.title || item._jobposting?.title,
      url: item.url,
      location: locationFromJobPosting(item._jobposting),
      department: null,
      postedAt: item.date_published || item._jobposting?.datePosted,
    }))
    .filter(Boolean);
}

async function scrapeTeamtailor(company, target) {
  const attempts = [];

  for (const endpoint of target.endpoints) {
    const response = await fetchJson(endpoint);
    const jobs = response.ok ? parseTeamtailorJobs(company, response.json) : null;
    const succeeded = Array.isArray(jobs);
    attempts.push(attemptFor(endpoint, response, succeeded, jobs?.length || 0));

    if (succeeded) {
      return resultForTarget(company, target, {
        endpoint,
        careersUrl: target.careersUrl,
        ats: "teamtailor",
        atsSlug: target.atsSlug,
        jobs,
        succeeded: true,
        attempts,
        errors: [],
      });
    }
  }

  return failedResult(company, target, attempts, "invalid Teamtailor response");
}

async function scrapeLeverTarget(company, target) {
  const slugs = [
    target.requestedAtsSlug,
    target.atsSlug,
  ].filter(Boolean);
  const attempts = [];

  for (const slug of [...new Set(slugs)]) {
    const endpoint = leverEndpoint(slug);
    const response = await fetchJson(endpoint);
    const jobs = response.ok ? parseLeverJobs(company, response.json) : null;
    const succeeded = Array.isArray(jobs);
    attempts.push(attemptFor(endpoint, response, succeeded, jobs?.length || 0, { slug }));

    if (succeeded) {
      return resultForTarget(company, target, {
        endpoint,
        careersUrl: `https://jobs.lever.co/${slug}`,
        ats: "lever",
        atsSlug: slug,
        jobs,
        succeeded: true,
        attempts,
        errors: [],
      });
    }
  }

  return failedResult(company, target, attempts, "invalid Lever response");
}

function parseWaymoJobsFromHtml(company, html, endpoint) {
  const $ = cheerio.load(html);
  const jobs = [];
  const seen = new Set();

  $('a[href*="/jobs/"]').each((_, element) => {
    const link = $(element);
    const href = normalizeUrl(link.attr("href"), "https://careers.withwaymo.com");
    const title = cleanText(link.text());
    if (!href || !title || seen.has(href)) return;
    if (/^\d+$/.test(title)) return;
    if (/^(read more|show more|show less|open roles|working at waymo|teams|search jobs|skip to jobs search results|g\s*&\s*a)$/i.test(title)) return;

    const url = new URL(href);
    if (url.pathname === "/jobs/search" || url.pathname.startsWith("/jobs/search/")) return;
    if (!url.pathname.startsWith("/jobs/")) return;
    if (/\/jobs\/\.|#/.test(href)) return;

    seen.add(href);
    const container = link.closest('[class*="job"], article, li, tr, div');
    const text = cleanText(container.text());
    const location = extractWaymoLocation(text, title);
    const job = makeJob(company, "custom", {
      title,
      url: href,
      location,
      department: null,
      baseUrl: endpoint,
    });
    if (job) jobs.push(job);
  });

  return dedupeByUrl(jobs);
}

function waymoMaxPageFromHtml(html) {
  const $ = cheerio.load(html);
  const pages = $('a[href*="/jobs/search?page="]')
    .map((_, element) => Number.parseInt(cleanText($(element).text()), 10))
    .get()
    .filter((page) => Number.isFinite(page) && page > 0);

  return Math.min(Math.max(1, ...pages), WAYMO_MAX_PAGES);
}

function extractWaymoLocation(text, title) {
  const remainder = cleanText(text).replace(cleanText(title), "").replace(/\bRead more\b.*$/i, "");
  const match = remainder.match(/([A-Z][A-Za-z .'-]+,\s*[A-Z][A-Za-z .'-]+(?:,\s*(?:United States|India|Japan|Poland|Taiwan|United Kingdom))?(?:\s*\+\s*\d+\s*more)?|Remote,\s*United States)/);
  return cleanText(match?.[1]) || null;
}

async function scrapeWaymoWithBrowser(company, target, attempts) {
  const browser = await chromium.launch({
    headless: true,
    args: ["--disable-http2"],
  });
  const page = await browser.newPage({
    userAgent: USER_AGENT,
    viewport: { width: 1440, height: 1200 },
  });

  try {
    const allJobs = [];
    let maxPage = 1;
    let firstResponse = null;

    for (let pageNumber = 1; pageNumber <= maxPage; pageNumber += 1) {
      const pageUrl = pageNumber === 1 ? target.endpoint : `${target.endpoint}?page=${pageNumber}`;
      const response = await page.goto(pageUrl, { waitUntil: "domcontentloaded", timeout: 30_000 });
      if (pageNumber === 1) firstResponse = response;
      await page
        .waitForFunction(
          () => /Open Roles|Department|jobs search results/i.test(document.body?.innerText || ""),
          { timeout: 15_000 },
        )
        .catch(() => {});
      if (page.isClosed()) {
        attempts.push({
          endpoint: pageUrl,
          method: "GET",
          source: "playwright_waf_fallback",
          httpStatus: response?.status() ?? null,
          finalUrl: pageUrl,
          attempts: 1,
          succeeded: false,
          jobCount: 0,
          error: "Waymo page closed before content could be parsed",
        });
        break;
      }
      await page.waitForTimeout(1_000).catch(() => {});
      if (page.isClosed()) break;
      const html = await page.content();
      const jobs = parseWaymoJobsFromHtml(company, html, pageUrl);
      allJobs.push(...jobs);

      if (pageNumber === 1) {
        maxPage = waymoMaxPageFromHtml(html);
      }

      attempts.push({
        endpoint: pageUrl,
        method: "GET",
        source: "playwright_waf_fallback",
        httpStatus: response?.status() ?? null,
        finalUrl: page.url(),
        attempts: 1,
        succeeded: jobs.length > 0,
        jobCount: jobs.length,
        error: jobs.length > 0 ? null : "no Waymo jobs found after browser render",
      });
    }

    const dedupedJobs = dedupeByUrl(allJobs);
    const succeeded = dedupedJobs.length > 0;
    attempts.push({
      endpoint: target.endpoint,
      method: "GET",
      source: "playwright_waf_fallback_summary",
      httpStatus: firstResponse?.status() ?? null,
      finalUrl: page.url(),
      attempts: maxPage,
      succeeded,
      jobCount: dedupedJobs.length,
      error: succeeded ? null : "no Waymo jobs found after browser render",
    });
    return dedupedJobs;
  } finally {
    await page.close().catch(() => {});
    await browser.close().catch(() => {});
  }
}

async function scrapeWaymo(company, target) {
  const attempts = [];
  const response = await fetchText(target.endpoint, {
    accept: "application/json,text/html,application/xhtml+xml",
  });
  let jobs = [];

  if (response.ok && response.text) {
    if (/json/i.test(response.contentType || "")) {
      try {
        const json = JSON.parse(response.text);
        jobs = parseWaymoJobsFromJson(company, json, target.endpoint);
      } catch {
        jobs = [];
      }
    } else {
      jobs = parseWaymoJobsFromHtml(company, response.text, target.endpoint);
    }
  }

  attempts.push(attemptFor(target.endpoint, response, jobs.length > 0, jobs.length, {
    source: "direct_fetch",
  }));

  const directHtmlHasPagination = response.text && waymoMaxPageFromHtml(response.text) > 1;
  if (jobs.length === 0 || response.status === 202 || directHtmlHasPagination) {
    const browserJobs = await scrapeWaymoWithBrowser(company, target, attempts).catch((error) => {
      attempts.push({
        endpoint: target.endpoint,
        method: "GET",
        source: "playwright_waf_fallback",
        httpStatus: null,
        finalUrl: target.endpoint,
        attempts: 1,
        succeeded: false,
        jobCount: 0,
        error: error?.message || "Waymo browser fallback failed",
      });
      return [];
    });
    if (browserJobs.length > 0) jobs = browserJobs;
  }

  const succeeded = jobs.length > 0;
  return resultForTarget(company, target, {
    endpoint: target.endpoint,
    careersUrl: target.careersUrl,
    ats: "custom",
    atsSlug: null,
    jobs,
    succeeded,
    attempts,
    errors: succeeded ? [] : [response.error || "no Waymo jobs found"],
  });
}

function parseWaymoJobsFromJson(company, json, endpoint) {
  const items = Array.isArray(json)
    ? json
    : Array.isArray(json?.jobs)
      ? json.jobs
      : Array.isArray(json?.results)
        ? json.results
        : [];

  return items
    .map((item) => makeJob(company, "custom", {
      title: item.title || item.name,
      url: item.url || item.absolute_url || item.path,
      location: item.location || item.locationsText,
      department: item.department || item.team,
      postedAt: item.postedAt || item.createdAt || item.updatedAt,
      baseUrl: endpoint,
    }))
    .filter(Boolean);
}

function parseSpaceXJobs(company, json) {
  if (!Array.isArray(json)) return null;

  return json
    .map((item) => makeJob(company, "custom", {
      title: item.title,
      url: `https://www.spacex.com/careers/jobs/?gh_jid=${item.greenhouseId}`,
      location: item.location,
      department: item.discipline || item.category,
      remoteText: item.location,
    }))
    .filter(Boolean);
}

async function scrapeSpaceX(company, target) {
  const response = await fetchJson(target.endpoint);
  const jobs = response.ok ? parseSpaceXJobs(company, response.json) : null;
  const succeeded = Array.isArray(jobs);

  return resultForTarget(company, target, {
    endpoint: target.endpoint,
    careersUrl: target.careersUrl,
    ats: "custom",
    atsSlug: null,
    jobs: jobs || [],
    succeeded,
    attempts: [attemptFor(target.endpoint, response, succeeded, jobs?.length || 0)],
    errors: succeeded ? [] : [response.error || "invalid SpaceX JSON response"],
  });
}

function workdayCareersUrl(workday) {
  return `https://${workday.tenant}.${workday.wd}.myworkdayjobs.com/en-US/${workday.site}`;
}

function workdayEndpoint(workday) {
  return `https://${workday.tenant}.${workday.wd}.myworkdayjobs.com/wday/cxs/${workday.tenant}/${workday.site}/jobs`;
}

function workdayJobUrl(workday, externalPath) {
  const path = String(externalPath || "").startsWith("/") ? externalPath : `/${externalPath}`;
  return normalizeUrl(`${workdayCareersUrl(workday)}${path}`);
}

async function fetchWorkdayPage(workday, offset) {
  return fetchJson(workdayEndpoint(workday), {
    method: "POST",
    body: JSON.stringify({ limit: WORKDAY_PAGE_SIZE, offset, searchText: "" }),
    headers: {
      "Content-Type": "application/json",
      "Referer": workdayCareersUrl(workday),
    },
  });
}

function parseWorkdayJobs(company, workday, postings) {
  return postings
    .map((posting) => makeJob(company, "workday", {
      title: posting.title,
      url: workdayJobUrl(workday, posting.externalPath),
      location: posting.locationsText,
      department: null,
      postedAt: null,
    }))
    .filter(Boolean);
}

async function scrapeWorkdayTarget(company, target) {
  const workday = target.workday;
  const jobs = [];
  const attempts = [];
  let totalAvailable = null;
  let failedError = null;

  for (let offset = 0; offset < WORKDAY_MAX_JOBS; offset += WORKDAY_PAGE_SIZE) {
    const response = await fetchWorkdayPage(workday, offset);
    const postings = response.ok && Array.isArray(response.json?.jobPostings) ? response.json.jobPostings : [];
    const total = Number(response.json?.total);
    if (Number.isFinite(total) && total > 0) totalAvailable = total;

    attempts.push({
      endpoint: workdayEndpoint(workday),
      method: "POST",
      offset,
      httpStatus: response.status,
      finalUrl: response.finalUrl,
      attempts: response.attempts,
      succeeded: response.ok && Array.isArray(response.json?.jobPostings),
      jobCount: postings.length,
      total: Number.isFinite(total) ? total : null,
      error: response.error,
    });

    if (!response.ok) {
      failedError = response.error || `HTTP ${response.status}`;
      break;
    }

    if (postings.length === 0) break;
    jobs.push(...parseWorkdayJobs(company, workday, postings));
    if (Number.isFinite(total) && offset + WORKDAY_PAGE_SIZE >= total) break;
  }

  const dedupedJobs = dedupeByUrl(jobs);
  const succeeded = dedupedJobs.length > 0;

  return resultForTarget(company, target, {
    endpoint: workdayEndpoint(workday),
    careersUrl: workdayCareersUrl(workday),
    ats: "workday",
    atsSlug: `${workday.tenant}/${workday.site}`,
    jobs: dedupedJobs,
    succeeded,
    attempts,
    errors: succeeded ? [] : [failedError || "no Workday jobs returned"],
    extra: {
      totalAvailable,
      capped: totalAvailable !== null && totalAvailable > WORKDAY_MAX_JOBS,
      pagesFetched: attempts.length,
      pagesScraped: attempts.filter((attempt) => attempt.jobCount > 0).length,
    },
  });
}

function attemptFor(endpoint, response, succeeded, jobCount, extra = {}) {
  return {
    endpoint,
    method: extra.method || "GET",
    httpStatus: response.status,
    finalUrl: response.finalUrl,
    contentType: response.contentType,
    attempts: response.attempts,
    succeeded,
    jobCount,
    error: response.error,
    ...extra,
  };
}

function resultForTarget(company, target, fields) {
  const jobs = dedupeByUrl(fields.jobs);

  return {
    id: company.id,
    name: company.name,
    source: SOURCE,
    ats: fields.ats,
    atsSlug: fields.atsSlug,
    careersUrl: fields.careersUrl,
    endpoint: fields.endpoint,
    succeeded: fields.succeeded,
    jobCount: jobs.length,
    newJobCount: 0,
    errors: fields.errors,
    attempts: fields.attempts,
    jobs,
    ...(fields.extra || {}),
  };
}

function failedResult(company, target, attempts, error) {
  return resultForTarget(company, target, {
    endpoint: attempts.at(-1)?.endpoint || target.endpoint || null,
    careersUrl: target.careersUrl,
    ats: target.ats,
    atsSlug: target.atsSlug,
    jobs: [],
    succeeded: false,
    attempts,
    errors: [error],
  });
}

function mergeJobs(existingJobs, scrapedJobs, successfulCompanyIds) {
  const originalUrls = new Set(
    existingJobs
      .map((job) => normalizeUrl(job?.url, job?.url))
      .filter(Boolean),
  );
  const byUrl = new Map();
  const added = [];

  for (const job of existingJobs) {
    if (successfulCompanyIds.has(job?.companyId)) continue;
    const key = normalizeUrl(job?.url, job?.url);
    if (key) byUrl.set(key, job);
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
      ats: result.ats,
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
  const byAts = {};

  for (const result of successful) {
    byAts[result.ats] = (byAts[result.ats] || 0) + 1;
  }

  return {
    targetCompanies: results.length,
    companiesSucceeded: successful.length,
    companiesFailed: failed.length,
    totalJobsScraped: results.reduce((sum, result) => sum + result.jobCount, 0),
    totalNewJobsAdded: addedJobs.length,
    totalJobsInFile: allJobs.length,
    byAts,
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

function fallbackNameFromId(id) {
  return id
    .split("-")
    .filter(Boolean)
    .map((word) => `${word.slice(0, 1).toUpperCase()}${word.slice(1)}`)
    .join(" ");
}

async function main() {
  const companies = JSON.parse(await readFile(COMPANIES_PATH, "utf8"));
  const companiesById = new Map(companies.map((company) => [company.id, company]));
  const targets = TARGETS
    .filter((target) => COMPANY_IDS_FILTER.size === 0 || COMPANY_IDS_FILTER.has(target.id))
    .map((target) => ({
      ...target,
      company: {
        ...(companiesById.get(target.id) || {}),
        id: target.id,
        name: companiesById.get(target.id)?.name || fallbackNameFromId(target.id),
      },
    }));
  const results = [];

  for (let index = 0; index < targets.length; index += 1) {
    const target = targets[index];
    const result = await target.scrape(target.company, target);
    results.push(result);

    const mark = result.succeeded ? "✓" : "✗";
    const detail = result.succeeded ? `${result.jobCount.toLocaleString()} jobs` : result.errors.join("; ");
    console.log(`${mark} ${result.name} — ${result.ats} — ${detail}`);

    if (index < targets.length - 1) await sleep(COMPANY_DELAY_MS);
  }

  const successful = results.filter((result) => result.succeeded);
  const failed = results.filter((result) => !result.succeeded);
  const scrapedJobs = dedupeByUrl(successful.flatMap((result) => result.jobs));
  const existingJobs = await readJsonIfExists(JOBS_PATH, []);
  const successfulCompanyIds = new Set(successful.map((result) => result.id));
  const { merged: allJobs, added: addedJobs } = mergeJobs(
    Array.isArray(existingJobs) ? existingJobs : [],
    scrapedJobs,
    successfulCompanyIds,
  );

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
  console.log(`Total jobs scraped: ${scrapedJobs.length}`);
  console.log(`New jobs added: ${addedJobs.length}`);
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
