import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import * as cheerio from "cheerio";
import { chromium } from "playwright";

const COMPANIES_PATH = new URL("../data/companies.json", import.meta.url);
const JOBS_PATH = new URL("../data/jobs.json", import.meta.url);
const SCRAPE_REPORT_PATH = new URL("../data/scrape-report.json", import.meta.url);

const FETCHED_AT = new Date().toISOString();
const SOURCE = "custom";
const REQUEST_TIMEOUT_MS = 30000;
const NAVIGATION_TIMEOUT_MS = 30000;
const NETWORK_IDLE_TIMEOUT_MS = 15000;
const PAGE_SETTLE_MS = 3000;
const APPLE_MAX_PAGES = 500;
const GOOGLE_MAX_PAGES = 50;
const META_MAX_PAGES = 60;
const MICROSOFT_PAGE_SIZE = 20;
const MICROSOFT_EIGHTFOLD_PAGE_SIZE = 10;
const UBER_PAGE_SIZE = 200;
const UBER_MAX_PAGES = 100;
const NIKE_MAX_PAGES = 120;
const CHROME_UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36";
const COMPANY_IDS_FILTER = new Set((process.env.COMPANY_IDS || "").split(",").map((id) => id.trim()).filter(Boolean));

const TARGETS = [
  {
    id: "apple",
    name: "Apple",
    requestedUrl: "https://jobs.apple.com/en-us/search?page=1",
    careersUrl: "https://jobs.apple.com/en-us/search?page=1",
  },
  {
    id: "microsoft",
    name: "Microsoft",
    requestedUrl: "https://careers.microsoft.com/v2/global/en/search.html",
    careersUrl: "https://apply.careers.microsoft.com/careers",
  },
  {
    id: "google",
    name: "Google",
    requestedUrl: "https://www.google.com/about/careers/applications/jobs/results/",
    careersUrl: "https://www.google.com/about/careers/applications/jobs/results/",
  },
  {
    id: "uber",
    name: "Uber",
    requestedUrl: "https://www.uber.com/global/en/careers/list/",
    careersUrl: "https://www.uber.com/us/en/careers/list/",
  },
  {
    id: "meta",
    name: "Meta",
    requestedUrl: "https://www.metacareers.com/jobs",
    careersUrl: "https://www.metacareers.com/jobs",
  },
  {
    id: "nike",
    name: "Nike",
    requestedUrl: "https://careers.nike.com/job-search-results/",
    careersUrl: "https://careers.nike.com/jobs",
  },
];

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

function canonicalAppleUrl(value, baseUrl) {
  const url = normalizeUrl(value, baseUrl);
  if (!url) return null;

  const parsed = new URL(url);
  if (parsed.pathname.endsWith("/locationPicker")) return null;
  parsed.search = "";
  parsed.hash = "";
  return parsed.toString();
}

function canonicalGoogleUrl(value, baseUrl) {
  const url = normalizeUrl(value, baseUrl);
  if (!url) return null;

  const path = new URL(url).pathname;
  const marker = "/jobs/results/";
  const index = path.toLowerCase().lastIndexOf(marker);
  if (index === -1) return url;

  const slug = path.slice(index + marker.length).split("/").filter(Boolean)[0];
  if (!slug) return url;
  return `https://careers.google.com/jobs/results/${slug}`;
}

function canonicalMetaUrl(value, baseUrl) {
  const url = normalizeUrl(value, baseUrl);
  if (!url) return null;

  const path = new URL(url).pathname;
  const id = path.match(/\/(?:profile\/job_details|jobs)\/(\d+)/)?.[1];
  if (!id) return url;
  return `https://www.metacareers.com/jobs/${id}/`;
}

function canonicalNikeUrl(value, baseUrl) {
  const url = normalizeUrl(value, baseUrl);
  if (!url) return null;

  const parsed = new URL(url);
  parsed.search = "";
  parsed.hash = "";
  return parsed.toString();
}

function makeJob(company, fields) {
  const title = cleanText(fields.title);
  const url = normalizeUrl(fields.url, fields.baseUrl || fields.url);
  if (!title || !url) return null;

  const location = cleanText(fields.location) || null;
  const department = cleanText(fields.department) || null;
  const remoteText = `${title} ${location || ""} ${department || ""} ${fields.remoteText || ""}`;

  return {
    id: `${company.id}-${slugify(title)}-${hashUrl(fields.idComponent || url)}`,
    companyId: company.id,
    title,
    url,
    location,
    department,
    remote: Boolean(fields.remote) || /\b(remote|work from home|wfh)\b/i.test(remoteText),
    postedAt: null,
    fetchedAt: FETCHED_AT,
    source: SOURCE,
  };
}

function dedupeByUrl(jobs) {
  const byUrl = new Map();

  for (const job of jobs) {
    const key = normalizeUrl(job.url, job.url);
    if (!key || byUrl.has(key)) continue;
    byUrl.set(key, job);
  }

  return [...byUrl.values()];
}

function pageReport({ pageUrl, finalUrl, paginationMethod, jobCount, newJobCount, selectorsUsed = [], status = null }) {
  return {
    pageUrl,
    finalUrl,
    paginationMethod,
    status,
    jobCount,
    newJobCount,
    selectorsUsed,
  };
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
  let lastError = null;

  for (let attempt = 0; attempt < 2; attempt += 1) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), options.timeout || REQUEST_TIMEOUT_MS);

    try {
      const response = await fetch(url, {
        ...options,
        signal: controller.signal,
        headers: {
          "user-agent": CHROME_UA,
          accept: "application/json,text/html,application/xhtml+xml,*/*",
          "accept-language": "en-US,en;q=0.9",
          ...(options.headers || {}),
        },
      });
      const text = await response.text();
      return { ok: response.ok, status: response.status, url: response.url, text, headers: response.headers };
    } catch (error) {
      lastError = error;
      if (attempt === 0) await sleep(1000);
    } finally {
      clearTimeout(timeout);
    }
  }

  return {
    ok: false,
    status: null,
    url,
    text: "",
    headers: null,
    error: lastError?.name === "AbortError" ? "timeout" : lastError?.code || lastError?.message || "fetch failed",
  };
}

async function fetchJson(url, options = {}) {
  const response = await fetchText(url, {
    ...options,
    headers: {
      accept: "application/json,*/*",
      ...(options.headers || {}),
    },
  });

  try {
    return { ...response, json: JSON.parse(response.text) };
  } catch {
    return { ...response, json: null };
  }
}

function baseResult(company, method) {
  return {
    id: company.id,
    name: company.name,
    requestedUrl: company.requestedUrl,
    careersUrl: company.careersUrl,
    finalUrl: company.careersUrl,
    method,
    succeeded: false,
    jobCount: 0,
    pagesScraped: 0,
    pagesFetched: 0,
    selectorsUsed: [],
    errors: [],
    pageReports: [],
    jobs: [],
  };
}

function finishResult(result, jobs, overrides = {}) {
  const dedupedJobs = dedupeByUrl(jobs);
  return {
    ...result,
    ...overrides,
    succeeded: dedupedJobs.length > 0,
    jobCount: dedupedJobs.length,
    pagesScraped: result.pageReports.filter((report) => report.jobCount > 0).length,
    pagesFetched: result.pageReports.length,
    jobs: dedupedJobs,
    errors: dedupedJobs.length > 0 ? result.errors : result.errors.length ? result.errors : ["no job listings found"],
  };
}

function appleJobsFromHtml(company, html, pageUrl) {
  const $ = cheerio.load(html);
  const jobs = [];
  const seenRoleNumbers = new Set();

  function locationFromContainer(container) {
    const explicit = cleanText(container.find(".table--advanced-search__location-sub").first().text());
    if (explicit) return explicit;

    const locationBlock = cleanText(container.find(".job-title-location").first().text());
    if (locationBlock) return cleanText(locationBlock.replace(/^Location/i, ""));

    const text = locationBlock || cleanText(container.text());
    return cleanText(text.match(/Location\s*(.+?)\s*Actions/i)?.[1]);
  }

  $('a[href*="/en-us/details/"]').each((_, element) => {
    const href = $(element).attr("href");
    if (!href || href.includes("/locationPicker")) return;

    const roleMatch = href.match(/\/details\/(\d{6,})(?:\/([^?#/]+))?/);
    if (!roleMatch) return;

    const roleNumber = roleMatch[1];
    if (seenRoleNumbers.has(roleNumber)) return;

    const container = $(element).closest(".job-list-item");
    const titleLink = container.find('a[href*="/en-us/details/"]').filter((__, link) => !$(link).attr("href")?.includes("/locationPicker")).first();
    const title = cleanText(titleLink.text()) || cleanText($(element).text());
    if (!title || /^see full role description$/i.test(title) || /^where we'?re hiring$/i.test(title)) return;

    const url = canonicalAppleUrl(href, pageUrl);
    if (!url) return;

    seenRoleNumbers.add(roleNumber);
    jobs.push(makeJob(company, {
      title,
      url,
      location: locationFromContainer(container),
      department: container.find(".team-name").first().text(),
      idComponent: roleNumber,
    }));
  });

  return jobs.filter(Boolean);
}

async function scrapeApple(company) {
  const result = baseResult(company, "apple_cheerio");
  const jobs = [];
  const seenUrls = new Set();

  for (let page = 1; page <= APPLE_MAX_PAGES; page += 1) {
    const pageUrl = `https://jobs.apple.com/en-us/search?page=${page}`;
    const response = await fetchText(pageUrl);
    if (!response.ok) {
      result.errors.push(`${pageUrl}: HTTP ${response.status}`);
      result.pageReports.push(pageReport({ pageUrl, finalUrl: response.url, paginationMethod: "page_param", status: response.status, jobCount: 0, newJobCount: 0, selectorsUsed: ["a[href*='/en-us/details/']"] }));
      break;
    }

    const pageJobs = appleJobsFromHtml(company, response.text, response.url);
    let newJobCount = 0;
    for (const job of pageJobs) {
      if (seenUrls.has(job.url)) continue;
      seenUrls.add(job.url);
      jobs.push(job);
      newJobCount += 1;
    }

    result.pageReports.push(pageReport({
      pageUrl,
      finalUrl: response.url,
      paginationMethod: "page_param",
      status: response.status,
      jobCount: pageJobs.length,
      newJobCount,
      selectorsUsed: ["a[href*='/en-us/details/']", ".job-list-item", ".team-name", ".table--advanced-search__location-sub"],
    }));

    if (pageJobs.length === 0 || newJobCount === 0) break;
  }

  return finishResult(result, jobs, { finalUrl: result.pageReports.at(-1)?.finalUrl || company.careersUrl });
}

function microsoftLegacyJobs(company, jobsData) {
  return jobsData
    .map((job) => makeJob(company, {
      title: job.title,
      url: job.applyUri || job.url || job.externalUrl || `https://careers.microsoft.com/us/en/job/${job.jobId}`,
      location: Array.isArray(job.properties?.Location) ? job.properties.Location.join(" | ") : job.properties?.Location,
      department: job.properties?.SubCategory || job.properties?.Profession || job.properties?.Category,
      idComponent: job.jobId,
    }))
    .filter(Boolean);
}

async function scrapeMicrosoftLegacyApi(company) {
  const result = baseResult(company, "microsoft_legacy_api");
  const jobs = [];
  const seenUrls = new Set();

  for (let page = 1; page <= 1000; page += 1) {
    const url = `https://gcsservices.careers.microsoft.com/search/api/v1/search?lc=en_us&pgSz=${MICROSOFT_PAGE_SIZE}&stk=MS_Careers_D_MSAdC_T1_NxMS_OtherT&pg=${page}`;
    let response;
    try {
      response = await fetchJson(url);
    } catch (error) {
      result.errors.push(`${url}: ${error?.code || error?.message || "fetch failed"}`);
      break;
    }

    const jobsData = response.json?.operationResult?.result?.jobs;
    if (!response.ok || !Array.isArray(jobsData)) {
      result.errors.push(`${url}: HTTP ${response.status}`);
      result.pageReports.push(pageReport({ pageUrl: url, finalUrl: response.url, paginationMethod: "legacy_api_page", status: response.status, jobCount: 0, newJobCount: 0, selectorsUsed: ["operationResult.result.jobs"] }));
      break;
    }

    const pageJobs = microsoftLegacyJobs(company, jobsData);
    let newJobCount = 0;
    for (const job of pageJobs) {
      if (seenUrls.has(job.url)) continue;
      seenUrls.add(job.url);
      jobs.push(job);
      newJobCount += 1;
    }

    result.pageReports.push(pageReport({ pageUrl: url, finalUrl: response.url, paginationMethod: "legacy_api_page", status: response.status, jobCount: pageJobs.length, newJobCount, selectorsUsed: ["operationResult.result.jobs"] }));
    if (jobsData.length === 0 || newJobCount === 0) break;
  }

  return finishResult(result, jobs, { careersUrl: "https://careers.microsoft.com/v2/global/en/search.html" });
}

function microsoftEightfoldUrl(position) {
  return `https://apply.careers.microsoft.com/careers/job/${position.id}?domain=microsoft.com`;
}

function microsoftEightfoldLocation(position) {
  const values = Array.isArray(position.standardizedLocations) && position.standardizedLocations.length > 0
    ? position.standardizedLocations
    : position.locations;
  return Array.isArray(values) ? values.join(" | ") : values;
}

function microsoftEightfoldJobs(company, positions) {
  return positions
    .map((position) => makeJob(company, {
      title: position.name,
      url: microsoftEightfoldUrl(position),
      location: microsoftEightfoldLocation(position),
      department: position.department || position.profession || position.jobFunction,
      remote: /remote/i.test(`${position.workLocationOption || ""} ${position.locationFlexibility || ""}`),
      idComponent: position.displayJobId || position.atsJobId || position.id,
    }))
    .filter(Boolean);
}

async function scrapeMicrosoftEightfoldApi(company, previousAttempt = null) {
  const result = baseResult(company, "microsoft_eightfold_api");
  const jobs = [];
  const seenUrls = new Set();
  if (previousAttempt?.pageReports?.length) result.pageReports.push(...previousAttempt.pageReports);
  if (previousAttempt?.errors?.length) result.errors.push(...previousAttempt.errors);

  let start = 0;
  let total = null;
  while (start < 10000) {
    const url = `https://apply.careers.microsoft.com/api/pcsx/search?domain=microsoft.com&query=&location=&start=${start}`;
    const response = await fetchJson(url, {
      headers: {
        referer: "https://apply.careers.microsoft.com/careers",
      },
    });
    const positions = Array.isArray(response.json?.data?.positions) ? response.json.data.positions : [];
    total = Number.isFinite(response.json?.data?.count) ? response.json.data.count : total;

    if (!response.ok || !Array.isArray(response.json?.data?.positions)) {
      result.errors.push(`${url}: HTTP ${response.status}`);
      result.pageReports.push(pageReport({ pageUrl: url, finalUrl: response.url, paginationMethod: "eightfold_start_offset", status: response.status, jobCount: 0, newJobCount: 0, selectorsUsed: ["data.positions"] }));
      break;
    }

    const pageJobs = microsoftEightfoldJobs(company, positions);
    let newJobCount = 0;
    for (const job of pageJobs) {
      if (seenUrls.has(job.url)) continue;
      seenUrls.add(job.url);
      jobs.push(job);
      newJobCount += 1;
    }

    result.pageReports.push(pageReport({ pageUrl: url, finalUrl: response.url, paginationMethod: "eightfold_start_offset", status: response.status, jobCount: pageJobs.length, newJobCount, selectorsUsed: ["data.positions"] }));
    if (positions.length === 0 || newJobCount === 0) break;

    start += positions.length || MICROSOFT_EIGHTFOLD_PAGE_SIZE;
    if (total !== null && start >= total) break;
  }

  const final = finishResult(result, jobs, {
    careersUrl: "https://apply.careers.microsoft.com/careers",
    finalUrl: "https://apply.careers.microsoft.com/careers",
  });
  if (final.succeeded) final.errors = [];
  return final;
}

async function scrapeMicrosoft(company) {
  const legacy = await scrapeMicrosoftLegacyApi(company);
  if (legacy.succeeded) return legacy;
  return scrapeMicrosoftEightfoldApi(company, legacy);
}

async function settlePage(page, url) {
  await page.goto(url, { waitUntil: "domcontentloaded", timeout: NAVIGATION_TIMEOUT_MS });
  try {
    await page.waitForLoadState("networkidle", { timeout: NETWORK_IDLE_TIMEOUT_MS });
  } catch {
    // Some careers pages keep analytics/network beacons open. The settle delay below
    // is the reliable signal for rendered job cards.
  }
  await page.waitForTimeout(PAGE_SETTLE_MS);
}

async function extractGoogleJobsFromPage(page, company) {
  const extracted = await page.evaluate(() => {
    const clean = (value) => String(value || "").replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim();
    const cards = [...document.querySelectorAll("[data-job-id], .qs79OE, .lLd3Je")];
    const jobs = [];
    const seen = new Set();

    function normalize(href) {
      try {
        const url = new URL(href, location.href);
        url.hash = "";
        return url.toString();
      } catch {
        return null;
      }
    }

    for (const card of cards) {
      const link = card.querySelector('a[href*="/jobs/results/"], a[href*="jobs/results/"]');
      const href = normalize(link?.getAttribute("href") || link?.href);
      const dataJobId = card.getAttribute("data-job-id");
      const url = href || (dataJobId ? `https://careers.google.com/jobs/results/${dataJobId}` : null);
      if (!url || seen.has(url)) continue;

      const title = clean(card.querySelector(".QJPWVe, h3, [role='heading']")?.textContent || link?.getAttribute("aria-label")?.replace(/^Learn more about\s+/i, ""));
      if (!title || /^jobs search results$/i.test(title)) continue;

      const location = clean(card.querySelector(".pwO9Dc .r0wTof, .r0wTof")?.textContent);
      const department = clean(card.querySelector(".RP7SMd span:last-child")?.textContent);
      const remoteText = clean(card.textContent);

      seen.add(url);
      jobs.push({ title, url, location, department, remote: /\bremote\b/i.test(remoteText) });
    }

    return jobs;
  });

  return extracted
    .map((job) => makeJob(company, {
      ...job,
      url: canonicalGoogleUrl(job.url, page.url()),
      baseUrl: page.url(),
    }))
    .filter(Boolean);
}

async function clickGoogleNext(page) {
  const locator = page.locator('a[aria-label*="next" i], button[aria-label*="next" i]').first();
  if ((await locator.count().catch(() => 0)) === 0) return false;
  if (!(await locator.isVisible().catch(() => false))) return false;
  if (await locator.isDisabled().catch(() => false)) return false;

  const href = await locator.evaluate((element) => element.href || element.getAttribute("href")).catch(() => null);
  try {
    await locator.click({ timeout: 10000 });
    try {
      await page.waitForLoadState("domcontentloaded", { timeout: 10000 });
    } catch {
      // Client-side navigation often does not trigger a full document load.
    }
    try {
      await page.waitForLoadState("networkidle", { timeout: NETWORK_IDLE_TIMEOUT_MS });
    } catch {
      // See settlePage comment.
    }
    await page.waitForTimeout(PAGE_SETTLE_MS);
    return true;
  } catch {
    if (!href) return false;
    await settlePage(page, href);
    return true;
  }
}

async function scrapeGoogle(company, context) {
  const result = baseResult(company, "google_playwright");
  const jobs = [];
  const seenUrls = new Set();
  const page = await context.newPage();
  page.setDefaultNavigationTimeout(NAVIGATION_TIMEOUT_MS);
  page.setDefaultTimeout(15000);

  try {
    await settlePage(page, company.careersUrl);
    for (let pageIndex = 1; pageIndex <= GOOGLE_MAX_PAGES; pageIndex += 1) {
      const pageUrl = page.url();
      const pageJobs = await extractGoogleJobsFromPage(page, company);
      let newJobCount = 0;
      for (const job of pageJobs) {
        if (seenUrls.has(job.url)) continue;
        seenUrls.add(job.url);
        jobs.push(job);
        newJobCount += 1;
      }

      result.pageReports.push(pageReport({
        pageUrl,
        finalUrl: page.url(),
        paginationMethod: pageIndex === 1 ? "initial" : "next_button",
        status: 200,
        jobCount: pageJobs.length,
        newJobCount,
        selectorsUsed: ["[data-job-id]", ".qs79OE", ".lLd3Je", 'a[href*="/jobs/results/"]'],
      }));

      if (pageJobs.length === 0 || newJobCount === 0) break;
      if (pageIndex >= GOOGLE_MAX_PAGES) break;
      const clicked = await clickGoogleNext(page);
      if (!clicked) break;
    }
  } catch (error) {
    result.errors.push(error?.message || "Google Playwright scrape failed");
  } finally {
    result.finalUrl = page.url();
    await page.close();
  }

  return finishResult(result, jobs, { finalUrl: result.finalUrl });
}

async function extractMetaJobsFromPage(page, company) {
  const extracted = await page.evaluate(() => {
    const clean = (value) => String(value || "").replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim();
    const cards = [
      ...document.querySelectorAll('[data-testid="job-listing"], .jobCard, a[href*="/profile/job_details/"], a[href*="/jobs/"]'),
    ];
    const jobs = [];
    const seen = new Set();

    function normalize(href) {
      try {
        const url = new URL(href, location.href);
        url.hash = "";
        return url.toString();
      } catch {
        return null;
      }
    }

    for (const card of cards) {
      const link = card.matches("a[href]") ? card : card.querySelector('a[href*="/profile/job_details/"], a[href*="/jobs/"]');
      const href = normalize(link?.getAttribute("href") || link?.href);
      const id = href?.match(/\/(?:profile\/job_details|jobs)\/(\d+)/)?.[1];
      if (!href || !id || seen.has(id)) continue;

      const title = clean(card.querySelector("h3, [role='heading']")?.textContent || link?.querySelector("h3")?.textContent || link?.getAttribute("aria-label"));
      if (!title) continue;

      const spans = [...card.querySelectorAll("span")]
        .map((span) => clean(span.textContent))
        .filter((text) => text && text !== "⋅");
      const filtered = spans.filter((text) => !/^multiple locations$/i.test(text));
      const location = filtered[0] || "";
      const department = [...new Set(filtered.slice(1))].join(" | ");
      const remoteText = clean(card.textContent);

      seen.add(id);
      jobs.push({ title, url: href, location, department, remote: /\bremote\b/i.test(remoteText), id });
    }

    return jobs;
  });

  return extracted
    .map((job) => makeJob(company, {
      ...job,
      url: canonicalMetaUrl(job.url, page.url()),
      baseUrl: page.url(),
      idComponent: job.id,
    }))
    .filter(Boolean);
}

function metaTotalPages(text) {
  const match = cleanText(text).match(/Page\s+\d+\s+of\s+(\d+)/i);
  const pages = Number.parseInt(match?.[1] || "", 10);
  return Number.isFinite(pages) && pages > 0 ? pages : null;
}

async function openMetaJobsPage(page, url) {
  await page.goto(url, { waitUntil: "domcontentloaded", timeout: NAVIGATION_TIMEOUT_MS });
  await page.waitForSelector('a[href*="/profile/job_details/"], a[href*="/jobs/"]', { timeout: 15000 }).catch(() => null);
  await page.waitForTimeout(PAGE_SETTLE_MS);
}

async function scrapeMeta(company, context) {
  const result = baseResult(company, "meta_playwright");
  const jobs = [];
  const seenUrls = new Set();
  const page = await context.newPage();
  page.setDefaultNavigationTimeout(NAVIGATION_TIMEOUT_MS);
  page.setDefaultTimeout(15000);

  try {
    await openMetaJobsPage(page, company.careersUrl);
    let totalPages = metaTotalPages(await page.locator("body").innerText().catch(() => "")) || META_MAX_PAGES;

    for (let pageIndex = 1; pageIndex <= Math.min(totalPages, META_MAX_PAGES); pageIndex += 1) {
      if (pageIndex > 1) {
        await openMetaJobsPage(page, `https://www.metacareers.com/jobsearch?page=${pageIndex}`);
        totalPages = metaTotalPages(await page.locator("body").innerText().catch(() => "")) || totalPages;
      }

      const pageUrl = page.url();
      const pageJobs = await extractMetaJobsFromPage(page, company);
      let newJobCount = 0;
      for (const job of pageJobs) {
        if (seenUrls.has(job.url)) continue;
        seenUrls.add(job.url);
        jobs.push(job);
        newJobCount += 1;
      }

      result.pageReports.push(pageReport({
        pageUrl,
        finalUrl: page.url(),
        paginationMethod: pageIndex === 1 ? "initial" : "page_param",
        status: 200,
        jobCount: pageJobs.length,
        newJobCount,
        selectorsUsed: ['[data-testid="job-listing"]', ".jobCard", 'a[href*="/profile/job_details/"]', 'a[href*="/jobs/"]'],
      }));

      if (pageJobs.length === 0 || newJobCount === 0) break;
    }
  } catch (error) {
    result.errors.push(error?.message || "Meta Playwright scrape failed");
  } finally {
    result.finalUrl = page.url();
    await page.close();
  }

  return finishResult(result, jobs, { careersUrl: "https://www.metacareers.com/jobs", finalUrl: result.finalUrl });
}

function greenhouseLocation(job) {
  const values = [];
  if (job.location?.name) values.push(job.location.name);
  if (Array.isArray(job.offices)) {
    for (const office of job.offices) {
      if (office?.name) values.push(office.name);
    }
  }
  return [...new Set(values.map(cleanText).filter(Boolean))].join(" | ");
}

async function scrapeUberGreenhouse(company) {
  const result = baseResult(company, "uber_greenhouse_api");
  const apiUrl = "https://boards-api.greenhouse.io/v1/boards/uber/jobs";
  const response = await fetchJson(apiUrl);
  const jobsData = Array.isArray(response.json?.jobs) ? response.json.jobs : [];

  const jobs = jobsData
    .map((job) => makeJob(company, {
      title: job.title,
      url: job.absolute_url,
      location: greenhouseLocation(job),
      department: Array.isArray(job.departments) ? job.departments.map((department) => department.name).filter(Boolean).join(" | ") : null,
      idComponent: job.id,
    }))
    .filter(Boolean);

  result.pageReports.push(pageReport({ pageUrl: apiUrl, finalUrl: response.url, paginationMethod: "greenhouse_api", status: response.status, jobCount: jobs.length, newJobCount: jobs.length, selectorsUsed: ["Greenhouse API"] }));
  if (!response.ok || jobs.length === 0) result.errors.push(`${apiUrl}: HTTP ${response.status}`);
  return finishResult(result, jobs);
}

function longNumber(value) {
  if (typeof value === "number") return value;
  if (value && typeof value === "object" && Number.isFinite(value.low)) return value.low;
  return null;
}

function formatUberLocation(job) {
  const locations = Array.isArray(job.allLocations) && job.allLocations.length > 0 ? job.allLocations : [job.location].filter(Boolean);
  const formatted = locations.map((location) => {
    const city = cleanText(location?.city);
    const region = cleanText(location?.region);
    const country = cleanText(location?.countryName || location?.country);
    const parts = [];
    if (city) parts.push(city);
    if (region && region !== city) parts.push(region);
    if (country && country !== region && country !== city) parts.push(country);
    return parts.join(", ");
  });
  return [...new Set(formatted.filter(Boolean))].join(" | ");
}

function uberApiJobs(company, jobsData) {
  return jobsData
    .map((job) => makeJob(company, {
      title: job.title,
      url: `https://www.uber.com/careers/list/${job.id}`,
      location: formatUberLocation(job),
      department: job.department || job.team || job.programAndPlatform,
      remote: /\bremote\b/i.test(`${job.title || ""} ${formatUberLocation(job)}`),
      idComponent: job.id,
    }))
    .filter(Boolean);
}

async function openUberCareersPage(page, company) {
  const candidateUrls = [
    company.requestedUrl,
    company.careersUrl,
  ];

  for (const url of candidateUrls) {
    await settlePage(page, url);
    const hasJobs = await page.locator('a[href*="/careers/list/"]').evaluateAll((links) => links.some((link) => /\/careers\/list\/\d+/.test(link.href))).catch(() => false);
    const title = await page.title().catch(() => "");
    if (hasJobs || /job openings/i.test(title)) return page.url();
  }

  return page.url();
}

async function fetchUberApiPage(page, pageIndex, limit) {
  return page.evaluate(async ({ pageIndex: requestedPage, limit: requestedLimit }) => {
    const response = await fetch("/api/loadSearchJobsResults?localeCode=en", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-csrf-token": "x",
        "x-uber-sites-page-edge-cache-enabled": "true",
      },
      body: JSON.stringify({
        limit: requestedLimit,
        page: requestedPage,
        params: {
          department: [],
          lineOfBusinessName: [],
          location: [],
          programAndPlatform: [],
          team: [],
        },
      }),
    });
    const text = await response.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      // Keep the raw text for diagnostics.
    }
    return { ok: response.ok, status: response.status, url: response.url, text, json };
  }, { pageIndex, limit });
}

async function scrapeUberApiFromPage(company, page, previousAttempt) {
  const result = baseResult(company, "uber_playwright_api");
  const jobs = [];
  const seenUrls = new Set();
  if (previousAttempt?.pageReports?.length) result.pageReports.push(...previousAttempt.pageReports);

  let total = null;
  for (let pageIndex = 0; pageIndex < UBER_MAX_PAGES; pageIndex += 1) {
    const response = await fetchUberApiPage(page, pageIndex, UBER_PAGE_SIZE);
    const jobsData = Array.isArray(response.json?.data?.results) ? response.json.data.results : [];
    total = longNumber(response.json?.data?.totalResults) ?? total;

    if (!response.ok || !Array.isArray(response.json?.data?.results)) {
      result.errors.push(`${response.url || "/api/loadSearchJobsResults"}: HTTP ${response.status}`);
      result.pageReports.push(pageReport({ pageUrl: response.url || page.url(), finalUrl: page.url(), paginationMethod: "uber_browser_api", status: response.status, jobCount: 0, newJobCount: 0, selectorsUsed: ["data.results"] }));
      break;
    }

    const pageJobs = uberApiJobs(company, jobsData);
    let newJobCount = 0;
    for (const job of pageJobs) {
      if (seenUrls.has(job.url)) continue;
      seenUrls.add(job.url);
      jobs.push(job);
      newJobCount += 1;
    }

    result.pageReports.push(pageReport({ pageUrl: response.url, finalUrl: page.url(), paginationMethod: "uber_browser_api", status: response.status, jobCount: pageJobs.length, newJobCount, selectorsUsed: ["data.results"] }));
    if (jobsData.length === 0 || newJobCount === 0) break;
    if (total !== null && jobs.length >= total) break;
  }

  return finishResult(result, jobs, { careersUrl: page.url(), finalUrl: page.url() });
}

async function extractUberDomJobs(page, company) {
  const extracted = await page.evaluate(() => {
    const clean = (value) => String(value || "").replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim();
    return [...document.querySelectorAll('a[href*="/careers/list/"]')]
      .map((link) => {
        if (!/\/careers\/list\/\d+/.test(link.href)) return null;
        const container = link.closest("a, li, article, div");
        const text = clean(container?.innerText || link.textContent);
        const location = text.match(/\bLocation\s+(.+?)(?:\s+Role\s+|\s+Sub-Team\s+|$)/i)?.[1];
        const department = text.match(/\bSub-Team\s+(.+?)(?:\s+Location\s+|$)/i)?.[1];
        return {
          title: clean(link.textContent || link.getAttribute("aria-label")),
          url: link.href,
          location,
          department,
        };
      })
      .filter(Boolean);
  });

  return extracted.map((job) => makeJob(company, job)).filter(Boolean);
}

async function scrapeUberDomScroll(company, page, previousAttempt) {
  const result = baseResult(company, "uber_playwright_dom_scroll");
  const jobs = [];
  const seenUrls = new Set();
  if (previousAttempt?.pageReports?.length) result.pageReports.push(...previousAttempt.pageReports);

  for (let index = 0; index < UBER_MAX_PAGES; index += 1) {
    const pageJobs = await extractUberDomJobs(page, company);
    let newJobCount = 0;
    for (const job of pageJobs) {
      if (seenUrls.has(job.url)) continue;
      seenUrls.add(job.url);
      jobs.push(job);
      newJobCount += 1;
    }

    result.pageReports.push(pageReport({ pageUrl: page.url(), finalUrl: page.url(), paginationMethod: index === 0 ? "initial" : "show_more_or_scroll", status: 200, jobCount: pageJobs.length, newJobCount, selectorsUsed: ['a[href*="/careers/list/"]'] }));

    const showMore = page.getByRole("button", { name: /show more openings/i }).first();
    if ((await showMore.count().catch(() => 0)) > 0 && await showMore.isVisible().catch(() => false)) {
      await showMore.click({ timeout: 10000 }).catch(() => null);
    } else {
      await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    }
    await page.waitForTimeout(2000);
    if (newJobCount === 0 && index > 0) break;
  }

  return finishResult(result, jobs, { careersUrl: page.url(), finalUrl: page.url() });
}

async function scrapeUber(company, context) {
  const greenhouse = await scrapeUberGreenhouse(company);
  if (greenhouse.succeeded) return greenhouse;

  const page = await context.newPage();
  page.setDefaultNavigationTimeout(NAVIGATION_TIMEOUT_MS);
  page.setDefaultTimeout(15000);

  try {
    await openUberCareersPage(page, company);
    const apiResult = await scrapeUberApiFromPage(company, page, greenhouse);
    if (apiResult.succeeded) return apiResult;
    return scrapeUberDomScroll(company, page, apiResult);
  } catch (error) {
    const failed = baseResult(company, "uber_playwright");
    failed.errors.push(error?.message || "Uber Playwright scrape failed");
    failed.finalUrl = page.url();
    return failed;
  } finally {
    await page.close();
  }
}

function nikeCustomField(job, key) {
  return Array.isArray(job.customFields)
    ? cleanText(job.customFields.find((field) => field?.cfKey === key)?.value)
    : "";
}

function nikeLocation(job) {
  const values = Array.isArray(job.locations) ? job.locations : [];
  return [...new Set(values.map((location) => cleanText(
    location?.cityStateAbbr
      || location?.cityState
      || [location?.city, location?.state || location?.stateAbbr, location?.country].filter(Boolean).join(", ")
      || location?.locationText,
  )).filter(Boolean))].join(" | ");
}

function nikeUrl(job) {
  if (job.originalURL) return canonicalNikeUrl(`/${job.originalURL}`, "https://careers.nike.com/jobs");
  return canonicalNikeUrl(job.applyURL, "https://careers.nike.com/jobs");
}

function nikeApiJobs(company, jobsData) {
  return jobsData
    .map((job) => {
      const department = [
        nikeCustomField(job, "cf_job_category"),
        nikeCustomField(job, "cf_job_family"),
      ].filter(Boolean).join(" | ");

      return makeJob(company, {
        title: job.title,
        url: nikeUrl(job),
        location: nikeLocation(job),
        department,
        remote: Boolean(job.isRemote) || Array.isArray(job.locations) && job.locations.some((location) => location?.isRemote),
        idComponent: job.requisitionID || job.reference || job.uniqueID,
      });
    })
    .filter(Boolean);
}

async function fetchNikeApiPage(page, pageNumber) {
  return page.evaluate(async (requestedPageNumber) => {
    const params = new URLSearchParams({
      radius: "80",
      page_number: String(requestedPageNumber),
    });
    const response = await fetch(`/api/get-jobs?${params.toString()}`, {
      method: "POST",
      headers: {
        accept: "application/json",
        "content-type": "application/json",
      },
      body: JSON.stringify({
        disable_switch_search_mode: true,
        site_available_languages: ["en"],
      }),
    });
    const text = await response.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      // Keep raw text for diagnostics.
    }
    return { ok: response.ok, status: response.status, url: response.url, text, json };
  }, pageNumber);
}

async function extractNikeDomJobs(page, company) {
  const extracted = await page.evaluate(() => {
    const clean = (value) => String(value || "").replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim();
    return [...document.querySelectorAll(".results-list__item, .job-list-item, [data-job-id], a[href*='/job/']")]
      .map((element) => {
        const card = element.matches("a[href]") ? element.closest(".results-list__item, .job-list-item, li, article, div") || element : element;
        const link = card.matches("a[href]") ? card : card.querySelector("a[href*='/job/']");
        const href = link?.getAttribute("href") || link?.href;
        if (!href) return null;

        const title = clean(card.querySelector(".results-list__item-title, h3, [role='heading']")?.textContent || link.textContent || link.getAttribute("aria-label"));
        if (!title || /^view job$/i.test(title)) return null;

        return {
          title,
          url: href,
          location: clean(card.querySelector(".results-list__item-street--label, [data-testid*='location']")?.textContent),
          department: clean(card.querySelector(".results-list__categories--label, [data-testid*='category']")?.textContent),
          idComponent: href.match(/\/job\/([^/?#]+)/)?.[1],
        };
      })
      .filter(Boolean);
  });

  return extracted
    .map((job) => makeJob(company, {
      ...job,
      url: canonicalNikeUrl(job.url, page.url()),
      baseUrl: page.url(),
    }))
    .filter(Boolean);
}

async function scrapeNike(company, context) {
  const result = baseResult(company, "nike_playwright_api");
  const jobs = [];
  const seenUrls = new Set();
  const page = await context.newPage();
  page.setDefaultNavigationTimeout(NAVIGATION_TIMEOUT_MS);
  page.setDefaultTimeout(15000);

  try {
    await settlePage(page, company.careersUrl);
    let total = null;

    for (let pageNumber = 1; pageNumber <= NIKE_MAX_PAGES; pageNumber += 1) {
      const response = await fetchNikeApiPage(page, pageNumber);
      const jobsData = Array.isArray(response.json?.jobs) ? response.json.jobs : [];
      total = Number.isFinite(response.json?.totalJob) ? response.json.totalJob : total;

      if (!response.ok || !Array.isArray(response.json?.jobs)) {
        result.errors.push(`${response.url || "/api/get-jobs"}: HTTP ${response.status}`);
        result.pageReports.push(pageReport({ pageUrl: response.url || page.url(), finalUrl: page.url(), paginationMethod: "nike_browser_api", status: response.status, jobCount: 0, newJobCount: 0, selectorsUsed: ["jobs", "totalJob"] }));
        break;
      }

      const pageJobs = nikeApiJobs(company, jobsData);
      let newJobCount = 0;
      for (const job of pageJobs) {
        if (seenUrls.has(job.url)) continue;
        seenUrls.add(job.url);
        jobs.push(job);
        newJobCount += 1;
      }

      result.pageReports.push(pageReport({ pageUrl: response.url, finalUrl: page.url(), paginationMethod: "nike_browser_api", status: response.status, jobCount: pageJobs.length, newJobCount, selectorsUsed: ["jobs", "totalJob", "customFields"] }));
      if (jobsData.length === 0 || newJobCount === 0) break;
      if (total !== null && jobs.length >= total) break;
    }

    if (jobs.length === 0) {
      const domJobs = await extractNikeDomJobs(page, company);
      jobs.push(...domJobs);
      result.pageReports.push(pageReport({ pageUrl: page.url(), finalUrl: page.url(), paginationMethod: "initial_dom_fallback", status: 200, jobCount: domJobs.length, newJobCount: domJobs.length, selectorsUsed: [".job-list-item", ".results-list__item", "[data-job-id]", 'a[href*="/job/"]'] }));
    }
  } catch (error) {
    result.errors.push(error?.message || "Nike Playwright scrape failed");
  } finally {
    result.finalUrl = page.url();
    await page.close();
  }

  return finishResult(result, jobs, { careersUrl: "https://careers.nike.com/jobs", finalUrl: result.finalUrl });
}

function mergeJobs(existingJobs, scrapedJobs, targetCompanyIds) {
  const byUrl = new Map();

  for (const job of existingJobs) {
    if (targetCompanyIds.has(job.companyId)) continue;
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

function logCompanyResult(result) {
  const mark = result.succeeded ? "✓" : "✗";
  const pages = result.pagesFetched === 1 ? "1 page" : `${result.pagesFetched} pages`;
  const detail = result.succeeded ? `${result.jobCount.toLocaleString()} jobs — ${pages}` : (result.errors[0] || "blocked");
  console.log(`${mark} ${result.name} — ${detail}`);
}

function jobsAddedByCompany(scrapedJobs, existingJobUrls) {
  const counts = new Map();
  for (const job of scrapedJobs) {
    const key = normalizeUrl(job.url, job.url);
    if (!key || existingJobUrls.has(key)) continue;
    counts.set(job.companyId, (counts.get(job.companyId) || 0) + 1);
  }
  return counts;
}

async function main() {
  const companies = JSON.parse(await readFile(COMPANIES_PATH, "utf8"));
  const companiesById = new Map(companies.map((company) => [company.id, company]));
  const targets = TARGETS
    .filter((target) => COMPANY_IDS_FILTER.size === 0 || COMPANY_IDS_FILTER.has(target.id))
    .map((target) => ({
      ...target,
      ...companiesById.get(target.id),
      requestedUrl: target.requestedUrl,
      careersUrl: target.careersUrl,
      name: companiesById.get(target.id)?.name || target.name,
    }));

  const results = [];
  let browser = null;
  let context = null;

  async function getPlaywrightContext() {
    if (context) return context;

    browser = await chromium.launch({
      headless: true,
      args: ["--disable-http2"],
    });
    context = await browser.newContext({
      userAgent: CHROME_UA,
      viewport: { width: 1440, height: 1200 },
      extraHTTPHeaders: {
        Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,application/json;q=0.8,*/*;q=0.7",
        "Accept-Language": "en-US,en;q=0.9",
      },
    });
    return context;
  }

  try {
    for (const company of targets) {
      console.log(`→ ${company.name}`);
      let result;
      if (company.id === "apple") {
        result = await scrapeApple(company);
      } else if (company.id === "microsoft") {
        result = await scrapeMicrosoft(company);
      } else if (company.id === "google") {
        result = await scrapeGoogle(company, await getPlaywrightContext());
      } else if (company.id === "uber") {
        result = await scrapeUber(company, await getPlaywrightContext());
      } else if (company.id === "meta") {
        result = await scrapeMeta(company, await getPlaywrightContext());
      } else if (company.id === "nike") {
        result = await scrapeNike(company, await getPlaywrightContext());
      } else {
        throw new Error(`No scraper configured for ${company.id}`);
      }
      results.push(result);
      logCompanyResult(result);
    }
  } finally {
    if (context) await context.close();
    if (browser) await browser.close();
  }

  const existingJobs = await readJsonIfExists(JOBS_PATH, []);
  const existingJobUrls = new Set((Array.isArray(existingJobs) ? existingJobs : []).map((job) => normalizeUrl(job.url, job.url)).filter(Boolean));
  const scrapedJobs = dedupeByUrl(results.flatMap((result) => result.jobs));
  const addedByCompany = jobsAddedByCompany(scrapedJobs, existingJobUrls);
  const jobsAdded = [...addedByCompany.values()].reduce((sum, count) => sum + count, 0);
  const targetCompanyIds = new Set(targets.map((company) => company.id));
  const allJobs = mergeJobs(Array.isArray(existingJobs) ? existingJobs : [], scrapedJobs, targetCompanyIds);
  const successful = results.filter((result) => result.succeeded);
  const failed = results.filter((result) => !result.succeeded);
  const updatedCompanies = updateCompanies(companies, successful);

  const scrapeReport = {
    generatedAt: FETCHED_AT,
    source: SOURCE,
    type: "faang_custom",
    summary: {
      targetCompanies: targets.length,
      companiesSucceeded: successful.length,
      companiesFailed: failed.length,
      totalJobsScraped: scrapedJobs.length,
      jobsAdded,
      totalJobsInFile: allJobs.length,
      jobsAddedByCompany: Object.fromEntries([...addedByCompany.entries()].sort((a, b) => a[0].localeCompare(b[0]))),
    },
    companies: results.map(reportCompany),
  };

  await writeFile(JOBS_PATH, `${JSON.stringify(allJobs, null, 2)}\n`);
  await writeFile(COMPANIES_PATH, `${JSON.stringify(updatedCompanies, null, 2)}\n`);
  await appendScrapeReport(scrapeReport);

  console.log("");
  console.log("Summary");
  for (const company of targets) {
    console.log(`${company.name}: ${addedByCompany.get(company.id) || 0} new jobs`);
  }
  console.log(`Total new jobs: ${jobsAdded}`);
  console.log(`Total jobs in file: ${allJobs.length}`);

  if (failed.length > 0) {
    console.log("Failed companies:");
    for (const result of failed) {
      console.log(`- ${result.name}: ${result.errors.join("; ") || "blocked"}`);
    }
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
