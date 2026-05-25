import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import * as cheerio from "cheerio";

const COMPANIES_PATH = new URL("../data/companies.json", import.meta.url);
const CAREERS_REPORT_PATH = new URL("../data/careers-report.json", import.meta.url);
const JOBS_PATH = new URL("../data/jobs.json", import.meta.url);
const SCRAPE_REPORT_PATH = new URL("../data/scrape-report.json", import.meta.url);

const FETCHED_AT = new Date().toISOString();
const REQUEST_TIMEOUT_MS = 12000;
const RETRY_DELAY_MS = 2500;
const COMPANY_DELAY_MS = 500;
const ICIMS_LIMIT = 100;
const JIBE_LIMIT = 100;
const MAX_API_PAGES = 100;
const MAX_HTML_PAGES = 25;
const USER_AGENT = "meerko-icims-scraper/1.0";

const IGNORED_ICIMS_HOSTS = new Set([
  "analytics.jibecdn.com",
  "app.jibecdn.com",
  "cdn02.icims.com",
  "cdn13.icims.com",
  "dvuicsca6di2c.cloudfront.net",
  "i.icims.com",
  "ibrand-tools.icims.com",
  "icims.help",
  "images.icims.com",
  "login.icims.com",
  "provider.icims.com",
  "www.icims.com",
]);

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
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&amp;/gi, "&")
    .replace(/&#x2F;|&#47;/gi, "/")
    .replace(/&#61;/g, "=")
    .replace(/\\u002F/gi, "/")
    .replace(/\\u0026/gi, "&")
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

function toUrl(value, baseUrl = value) {
  const normalized = normalizeUrl(value, baseUrl);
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

function timestampToIso(value) {
  if (!value) return null;
  const date = new Date(String(value));
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

async function readJsonIfExists(path, fallback) {
  try {
    return JSON.parse(await readFile(path, "utf8"));
  } catch (error) {
    if (error?.code === "ENOENT") return fallback;
    throw error;
  }
}

async function fetchText(url, { accept = "text/html,application/xhtml+xml" } = {}) {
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
        contentType: response.headers.get("content-type") || null,
      };
    } catch (error) {
      clearTimeout(timeout);
      return {
        ok: false,
        status: null,
        finalUrl: url,
        text: "",
        attempts: attempt + 1,
        contentType: null,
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
    contentType: null,
    error: "fetch failed",
  };
}

async function fetchJson(url) {
  const response = await fetchText(url, { accept: "application/json" });
  if (!response.text) return { ...response, json: null };

  try {
    return { ...response, json: JSON.parse(response.text) };
  } catch {
    return { ...response, json: null, error: response.error || "invalid json" };
  }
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
    .map(cleanText)
    .filter(Boolean);
}

function extractUrlsFromHtml(html, baseUrl) {
  const $ = cheerio.load(html);
  const urls = [];

  const push = (value) => {
    const url = normalizeUrl(value, baseUrl);
    if (url) urls.push(url);
  };

  $("a[href], iframe[src], script[src], link[href], meta[content]").each((_, element) => {
    push($(element).attr("href") || $(element).attr("src") || $(element).attr("content"));
  });

  const normalized = cleanText(html);
  for (const match of normalized.matchAll(/https?:\\?\/\\?\/[^\s"'<>]+/gi)) {
    push(match[0]);
  }

  return unique(urls);
}

function extractCustomerIdsFromText(value) {
  const text = cleanText(value);
  const ids = [];

  const patterns = [
    /icims\.com\/jobs\/(\d{3,})\/jobs/gi,
    /api\.icims\.com\/customers\/(\d{3,})/gi,
    /customers\/(\d{3,})/gi,
    /\bc-(\d{3,})(?:[-.]|$)/gi,
    /"tenantId"\s*:\s*"?(\d{3,})"?/gi,
    /\btenantId["'=:\s]+(\d{3,})/gi,
    /\bcustomer(?:Id|ID|id)?["'=:\s]+(\d{3,})/gi,
  ];

  for (const pattern of patterns) {
    for (const match of text.matchAll(pattern)) ids.push(match[1]);
  }

  return unique(ids);
}

function extractCustomerIdsFromUrl(value) {
  const url = toUrl(value);
  if (!url) return [];

  const ids = [];
  const host = url.hostname.toLowerCase();
  const cHost = host.match(/^c-(\d{3,})-/);
  if (cHost) ids.push(cHost[1]);

  const segments = pathSegments(url);
  for (let index = 0; index < segments.length; index += 1) {
    const segment = segments[index];
    if (!/^\d{3,}$/.test(segment)) continue;
    const previous = segments[index - 1]?.toLowerCase();
    const next = segments[index + 1]?.toLowerCase();
    if (previous === "customers") ids.push(segment);
    if (previous === "jobs" && next === "jobs") ids.push(segment);
  }

  return unique(ids);
}

function extractCustomerIdsFromHtml(html, baseUrl) {
  return unique([
    ...extractCustomerIdsFromText(html),
    ...extractUrlsFromHtml(html, baseUrl).flatMap(extractCustomerIdsFromUrl),
  ]);
}

function hostedKeyFromUrl(value) {
  const url = toUrl(value);
  if (!url) return null;

  const host = url.hostname.toLowerCase();
  if (host.endsWith(".jibeapply.com")) return host.replace(/\.jibeapply\.com$/, "");
  if (host.endsWith(".i.icims.com")) {
    const match = host.match(/^c-\d+-\d+-(.+)\.i\.icims\.com$/);
    return match?.[1] || host.replace(/\.i\.icims\.com$/, "");
  }
  if (host.endsWith(".icims.com")) return host.replace(/\.icims\.com$/, "");
  return null;
}

function isHostedIcimsUrl(value) {
  const url = toUrl(value);
  if (!url) return false;

  const host = url.hostname.toLowerCase();
  if (IGNORED_ICIMS_HOSTS.has(host)) return false;
  if (host.endsWith(".jibecdn.com")) return false;
  if (host.endsWith(".jibeapply.com")) return true;
  if (host.endsWith(".i.icims.com")) return true;
  if (host.endsWith(".icims.com")) {
    if (url.pathname.startsWith("/icims2/")) return false;
    if (/privacy|legal|help|staticcontent|hostedcontent|platform_|images?/.test(url.pathname)) return false;
    return true;
  }

  return false;
}

function hostedUrlsFromSources(sources) {
  return unique(sources.filter(isHostedIcimsUrl));
}

function jobUrlForHost(baseUrl, jobId) {
  const url = toUrl(baseUrl);
  if (!url || !jobId) return null;
  return `${url.origin}/jobs/${encodeURIComponent(jobId)}/job`;
}

function jobUrlFromApplyUrl(applyUrl, baseUrl, jobId) {
  const apply = toUrl(applyUrl, baseUrl);
  if (apply?.hostname.toLowerCase().endsWith(".icims.com")) {
    return `${apply.origin}/jobs/${encodeURIComponent(jobId)}/job`;
  }

  return jobUrlForHost(baseUrl, jobId);
}

function locationFromParts(fields) {
  const full = cleanText(fields.fullLocation || fields.full_location);
  if (full) return full;

  const short = cleanText(fields.shortLocation || fields.short_location);
  if (short) return short;

  const location = cleanText(fields.location || fields.joblocation || fields.location_name);
  if (location) return location;

  return [fields.city, fields.state, fields.country].map(cleanText).filter(Boolean).join(", ") || null;
}

function makeJob(company, fields) {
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
    source: "icims",
  };
}

function makeIcimsApiJob(company, customerId, hostedUrl, item) {
  const value = item?.value || {};
  const jobId = cleanText(value.jobid || item?.id);
  const title = cleanText(value.jobtitle);
  const url = hostedUrl ? jobUrlForHost(hostedUrl, jobId) : `https://careers-${customerId}.icims.com/jobs/${encodeURIComponent(jobId)}/job`;

  return makeJob(company, {
    title,
    url,
    location: cleanText(value.joblocation) || null,
    department: cleanText(value.jobtype) || null,
    postedAt: null,
  });
}

function makeJibeJob(company, apiBaseUrl, item) {
  const data = item?.data || item || {};
  const jobId = cleanText(data.req_id || data.slug || data.jobid || data.id);
  const title = cleanText(data.title || data.jobtitle);
  const url = jobUrlFromApplyUrl(data.apply_url, apiBaseUrl, jobId);
  const category = Array.isArray(data.category) ? data.category.map(cleanText).filter(Boolean)[0] : data.category;
  const department = cleanText(data.department) || cleanText(category) || cleanText(data.brand) || null;

  return makeJob(company, {
    title,
    url,
    location: locationFromParts(data),
    department,
    postedAt: data.posted_date || data.create_date || data.update_date,
    remoteText: JSON.stringify({
      location_type: data.location_type,
      tags1: data.tags1,
      tags2: data.tags2,
      category: data.category,
    }),
  });
}

function titleFromUrl(urlString) {
  const url = toUrl(urlString);
  if (!url) return null;

  const segments = pathSegments(url);
  const jobsIndex = segments.findIndex((segment) => segment.toLowerCase() === "jobs");
  const slug = jobsIndex >= 0 ? segments[jobsIndex + 2] : segments.at(-2);
  if (!slug || slug.toLowerCase() === "job") return null;

  const words = slug
    .replace(/\.[a-z0-9]+$/i, "")
    .replace(/[-_+]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (!words || words.length < 4) return null;
  return words.replace(/\b\w/g, (char) => char.toUpperCase());
}

function extractLabeledValue(text, label, stopLabels) {
  const stop = stopLabels.map((value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
  const pattern = new RegExp(`${label}\\s+(.+?)(?:\\s+(?:${stop})\\b|$)`, "i");
  const match = cleanText(text).match(pattern);
  return match ? cleanText(match[1]) : null;
}

function parseHostedHtmlJobs(company, html, pageUrl) {
  const $ = cheerio.load(html);
  const jobs = [];
  const seen = new Set();

  $('a[href*="/jobs/"][href*="/job"]').each((_, element) => {
    const href = $(element).attr("href");
    const url = normalizeUrl(href, pageUrl);
    const parsed = toUrl(url);
    if (!parsed || !/\/jobs\/\d+\//i.test(parsed.pathname)) return;
    if (seen.has(url)) return;

    const container = $(element).closest("li, tr, article, .iCIMS_JobCardItem, .iCIMS_JobCard, .job, .job-row");
    const containerText = cleanText(container.text() || $(element).parent().text());
    const title = cleanText($(element).text())
      .replace(/^Position Title\s*/i, "")
      .replace(/^Job Title\s*/i, "")
      || titleFromUrl(url);

    const location = cleanText(container.find('[class*="location" i], [class*="city" i], [class*="state" i]').first().text())
      || extractLabeledValue(containerText, "City, State", ["Position Title", "Job Function", "Travel Requirements", "Position Type", "FLSA Status", "Requisition ID"])
      || extractLabeledValue(containerText, "Location", ["Position Title", "Job Function", "Department", "Travel Requirements", "Position Type", "Requisition ID"]);
    const department = cleanText(container.find('[class*="department" i], [class*="category" i], [class*="function" i]').first().text())
      || extractLabeledValue(containerText, "Job Function", ["Travel Requirements", "Position Type", "FLSA Status", "Requisition ID", "Relocation"])
      || extractLabeledValue(containerText, "Department", ["Location", "Position Type", "Requisition ID"]);

    const job = makeJob(company, {
      title,
      url: `${parsed.origin}${parsed.pathname}`,
      location,
      department,
      postedAt: null,
      remoteText: containerText,
    });

    if (!job) return;
    seen.add(job.url);
    jobs.push(job);
  });

  return jobs;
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

function icimsApiEndpoint(customerId, offset) {
  const url = new URL(`https://api.icims.com/customers/${encodeURIComponent(customerId)}/jobs`);
  url.searchParams.set("ss", "active");
  url.searchParams.set("igf", "jobid,jobtitle,joblocation,jobtype");
  url.searchParams.set("icp", "1");
  url.searchParams.set("ili", String(ICIMS_LIMIT));
  url.searchParams.set("in", String(offset));
  return url.toString();
}

async function scrapeIcimsApi(company, customerId, hostedUrl) {
  const jobs = [];
  const attempts = [];
  let authBlocked = false;

  for (let pageIndex = 0; pageIndex < MAX_API_PAGES; pageIndex += 1) {
    const offset = pageIndex * ICIMS_LIMIT;
    const endpoint = icimsApiEndpoint(customerId, offset);
    const response = await fetchJson(endpoint);
    const results = Array.isArray(response.json?.searchResults) ? response.json.searchResults : null;

    attempts.push({
      source: "icims_api",
      endpoint,
      httpStatus: response.status,
      finalUrl: response.finalUrl,
      attempts: response.attempts,
      succeeded: response.ok && Array.isArray(results),
      jobCount: Array.isArray(results) ? results.length : 0,
      error: response.error || (response.ok && Array.isArray(results) ? null : `HTTP ${response.status}`),
    });

    if (response.status === 401 || response.status === 403) {
      authBlocked = true;
      break;
    }

    if (!response.ok || !Array.isArray(results)) break;

    jobs.push(...results.map((item) => makeIcimsApiJob(company, customerId, hostedUrl, item)).filter(Boolean));
    if (results.length === 0 || results.length < ICIMS_LIMIT) break;
  }

  return {
    source: "icims_api",
    customerId,
    jobs: dedupeByUrl(jobs),
    attempts,
    authBlocked,
  };
}

function pageApiBases(html, finalUrl) {
  const $ = cheerio.load(html);
  const bases = [];

  $("base[href]").each((_, element) => {
    const href = normalizeUrl($(element).attr("href"), finalUrl);
    if (href) bases.push(href);
  });

  const jibeCid = html.match(/window\._jibe\s*=\s*\{[^}]*"cid"\s*:\s*"([^"]+)"/)?.[1]
    || html.match(/window\._jibe\s*=\s*\{[^}]*cid\s*:\s*['"]([^'"]+)/)?.[1];
  if (jibeCid) bases.push(`https://${jibeCid}.jibeapply.com/`);

  const final = toUrl(finalUrl);
  if (final) bases.push(final.origin);

  return unique(bases.filter((base) => {
    const url = toUrl(base);
    if (!url) return false;
    const host = url.hostname.toLowerCase();
    return host.endsWith(".jibeapply.com")
      || host.endsWith(".i.icims.com")
      || host === "jobs.statefarm.com"
      || /^jobs\./.test(host)
      || /^careers\./.test(host);
  }));
}

async function scrapeJibeApi(company, apiBaseUrl) {
  const jobs = [];
  const attempts = [];
  const customerIds = [];
  const base = normalizeUrl(apiBaseUrl, apiBaseUrl);
  if (!base) return { source: "jibe_api", apiBaseUrl, jobs: [], attempts, customerIds };

  for (let page = 1; page <= MAX_API_PAGES; page += 1) {
    const endpoint = new URL("/api/jobs", base);
    endpoint.searchParams.set("limit", String(JIBE_LIMIT));
    endpoint.searchParams.set("page", String(page));

    const response = await fetchJson(endpoint.toString());
    const pageJobs = Array.isArray(response.json?.jobs) ? response.json.jobs : null;

    attempts.push({
      source: "jibe_api",
      endpoint: endpoint.toString(),
      httpStatus: response.status,
      finalUrl: response.finalUrl,
      attempts: response.attempts,
      succeeded: response.ok && Array.isArray(pageJobs),
      jobCount: Array.isArray(pageJobs) ? pageJobs.length : 0,
      totalCount: Number.isFinite(response.json?.totalCount) ? response.json.totalCount : null,
      error: response.error || (response.ok && Array.isArray(pageJobs) ? null : `HTTP ${response.status}`),
    });

    if (!response.ok || !Array.isArray(pageJobs)) break;

    customerIds.push(...extractCustomerIdsFromText(JSON.stringify(response.json)));
    jobs.push(...pageJobs.map((item) => makeJibeJob(company, base, item)).filter(Boolean));

    const totalCount = Number(response.json?.totalCount || response.json?.count || 0);
    if (pageJobs.length === 0 || pageJobs.length < JIBE_LIMIT) break;
    if (totalCount > 0 && jobs.length >= totalCount) break;
  }

  return {
    source: "jibe_api",
    apiBaseUrl: base,
    jobs: dedupeByUrl(jobs),
    attempts,
    customerIds: unique(customerIds),
  };
}

function searchPageUrl(hostedUrl, pageIndex) {
  const parsed = toUrl(hostedUrl);
  if (!parsed) return null;

  if (/\/jobs\/\d+\//i.test(parsed.pathname)) return pageIndex === 0 ? parsed.toString() : null;

  const url = new URL(parsed.toString());
  if (!url.pathname.includes("/jobs/search")) {
    url.pathname = "/jobs/search";
    url.search = "";
  }

  if (!url.searchParams.has("ss")) url.searchParams.set("ss", "1");
  url.searchParams.set("in_iframe", "1");
  url.searchParams.set("pr", String(pageIndex));
  return url.toString();
}

async function scrapeHostedHtml(company, hostedUrl) {
  const jobsByUrl = new Map();
  const attempts = [];

  for (let pageIndex = 0; pageIndex < MAX_HTML_PAGES; pageIndex += 1) {
    const pageUrl = searchPageUrl(hostedUrl, pageIndex);
    if (!pageUrl) break;

    const response = await fetchText(pageUrl);
    const pageJobs = response.ok ? parseHostedHtmlJobs(company, response.text, response.finalUrl) : [];
    let newJobCount = 0;

    for (const job of pageJobs) {
      if (jobsByUrl.has(job.url)) continue;
      jobsByUrl.set(job.url, job);
      newJobCount += 1;
    }

    attempts.push({
      source: "hosted_html",
      endpoint: pageUrl,
      httpStatus: response.status,
      finalUrl: response.finalUrl,
      attempts: response.attempts,
      succeeded: response.ok,
      jobCount: pageJobs.length,
      newJobCount,
      error: response.error || (response.ok ? null : `HTTP ${response.status}`),
    });

    if (!response.ok) break;
    if (pageJobs.length === 0 || newJobCount === 0) break;
  }

  return {
    source: "hosted_html",
    hostedUrl,
    jobs: [...jobsByUrl.values()],
    attempts,
  };
}

async function fetchHostedPages(hostedUrls) {
  const pages = [];

  for (const hostedUrl of hostedUrls) {
    const response = await fetchText(hostedUrl);
    pages.push({
      hostedUrl,
      response,
      customerIds: response.ok ? extractCustomerIdsFromHtml(response.text, response.finalUrl) : [],
      apiBases: response.ok ? pageApiBases(response.text, response.finalUrl) : [],
      extractedUrls: response.ok ? extractUrlsFromHtml(response.text, response.finalUrl) : [],
    });
  }

  return pages;
}

async function resolveCustomerIdFromJobs(jobs) {
  for (const job of jobs.slice(0, 3)) {
    const response = await fetchText(job.url);
    if (!response.ok) continue;

    const [customerId] = extractCustomerIdsFromHtml(response.text, response.finalUrl);
    if (customerId) return {
      customerId,
      endpoint: response.finalUrl,
      httpStatus: response.status,
    };
  }

  return null;
}

function resultFromScrape(company, reportCompany, scrape, details = {}) {
  const jobs = dedupeByUrl(scrape.jobs);
  const customerId = details.customerId || scrape.customerId || null;
  const fallbackSlug = details.fallbackSlug || hostedKeyFromUrl(scrape.apiBaseUrl || scrape.hostedUrl || reportCompany.careersUrl);

  return {
    id: company.id,
    name: company.name,
    careersUrl: reportCompany.careersUrl,
    requestedCareersUrl: reportCompany.careersUrl,
    ats: "icims",
    atsSlug: customerId || fallbackSlug || null,
    customerId,
    endpoint: scrape.apiBaseUrl || scrape.hostedUrl || scrape.attempts?.[0]?.endpoint || null,
    scrapeSource: scrape.source,
    succeeded: jobs.length > 0,
    jobCount: jobs.length,
    newJobCount: 0,
    errors: jobs.length > 0 ? [] : ["no iCIMS jobs found"],
    attempts: scrape.attempts || [],
    jobs,
    customerIdResolution: details.customerIdResolution || null,
  };
}

function failureReason(attempts, hadCustomerIds, hostedUrls) {
  if (!hadCustomerIds && hostedUrls.length === 0) return "could not extract customer ID or hosted iCIMS jobs page";

  const authStatuses = attempts.filter((attempt) => attempt.httpStatus === 401 || attempt.httpStatus === 403);
  if (authStatuses.length > 0 && attempts.every((attempt) => attempt.source === "icims_api" || attempt.jobCount === 0)) {
    return "iCIMS API requires auth and hosted fallback returned no jobs";
  }

  const statuses = [...new Set(attempts.map((attempt) => attempt.httpStatus).filter(Boolean))];
  if (statuses.length > 0) return `no iCIMS jobs found; HTTP statuses ${statuses.join("/")}`;

  return hadCustomerIds ? "no iCIMS jobs found" : "could not extract customer ID";
}

async function scrapeCompany(reportCompany, company) {
  const initialSources = [
    reportCompany.careersUrl,
    reportCompany.jobLinkPattern,
    ...(Array.isArray(reportCompany.atsLinks) ? reportCompany.atsLinks.map((link) => link?.url) : []),
  ].filter(Boolean);
  const attempts = [];
  const customerIds = [];
  const hostedUrls = hostedUrlsFromSources(initialSources);

  if (reportCompany.careersUrl) {
    const careersResponse = await fetchText(reportCompany.careersUrl);
    attempts.push({
      source: "careers_page",
      endpoint: reportCompany.careersUrl,
      httpStatus: careersResponse.status,
      finalUrl: careersResponse.finalUrl,
      attempts: careersResponse.attempts,
      succeeded: careersResponse.ok,
      jobCount: 0,
      error: careersResponse.error || (careersResponse.ok ? null : `HTTP ${careersResponse.status}`),
    });

    if (careersResponse.ok) {
      customerIds.push(...extractCustomerIdsFromHtml(careersResponse.text, careersResponse.finalUrl));
      hostedUrls.push(...hostedUrlsFromSources(extractUrlsFromHtml(careersResponse.text, careersResponse.finalUrl)));
    }
  }

  customerIds.push(...initialSources.flatMap(extractCustomerIdsFromText), ...initialSources.flatMap(extractCustomerIdsFromUrl));

  const uniqueHostedUrls = hostedUrlsFromSources(hostedUrls);
  const uniqueCustomerIds = unique(customerIds);
  const primaryHostedUrl = uniqueHostedUrls.find((url) => /\.icims\.com/i.test(url)) || uniqueHostedUrls[0] || null;

  for (const customerId of uniqueCustomerIds) {
    const apiResult = await scrapeIcimsApi(company, customerId, primaryHostedUrl);
    attempts.push(...apiResult.attempts);
    if (apiResult.jobs.length > 0) {
      console.log(`✓ ${company.name} — icims — ${apiResult.jobs.length} jobs`);
      return resultFromScrape(company, reportCompany, apiResult);
    }
  }

  const hostedPages = await fetchHostedPages(uniqueHostedUrls);
  for (const page of hostedPages) {
    attempts.push({
      source: "hosted_page",
      endpoint: page.hostedUrl,
      httpStatus: page.response.status,
      finalUrl: page.response.finalUrl,
      attempts: page.response.attempts,
      succeeded: page.response.ok,
      jobCount: 0,
      error: page.response.error || (page.response.ok ? null : `HTTP ${page.response.status}`),
    });
    customerIds.push(...page.customerIds);
  }

  const apiBases = unique(hostedPages.flatMap((page) => page.apiBases));
  for (const apiBase of apiBases) {
    const jibeResult = await scrapeJibeApi(company, apiBase);
    attempts.push(...jibeResult.attempts);
    if (jibeResult.jobs.length === 0) continue;

    const knownCustomerId = unique([
      ...customerIds,
      ...extractCustomerIdsFromUrl(apiBase),
      ...(jibeResult.customerIds || []),
      ...jibeResult.jobs.flatMap((job) => extractCustomerIdsFromText(JSON.stringify(job))),
    ])[0];
    const detailResolution = knownCustomerId ? null : await resolveCustomerIdFromJobs(jibeResult.jobs);
    const customerId = knownCustomerId || detailResolution?.customerId || null;

    console.log(`✓ ${company.name} — icims — ${jibeResult.jobs.length} jobs`);
    return resultFromScrape(company, reportCompany, jibeResult, {
      customerId,
      customerIdResolution: detailResolution,
    });
  }

  for (const hostedUrl of uniqueHostedUrls) {
    const htmlResult = await scrapeHostedHtml(company, hostedUrl);
    attempts.push(...htmlResult.attempts);
    if (htmlResult.jobs.length === 0) continue;

    const detailResolution = await resolveCustomerIdFromJobs(htmlResult.jobs);
    const customerId = unique([...customerIds, detailResolution?.customerId])[0] || null;

    console.log(`✓ ${company.name} — icims — ${htmlResult.jobs.length} jobs`);
    return resultFromScrape(company, reportCompany, htmlResult, {
      customerId,
      customerIdResolution: detailResolution,
    });
  }

  const reason = failureReason(attempts, uniqueCustomerIds.length > 0, uniqueHostedUrls);
  console.log(`✗ ${company.name} — ${reason}`);

  return {
    id: company.id,
    name: company.name,
    careersUrl: reportCompany.careersUrl,
    requestedCareersUrl: reportCompany.careersUrl,
    ats: null,
    atsSlug: null,
    customerId: null,
    endpoint: null,
    scrapeSource: null,
    succeeded: false,
    jobCount: 0,
    newJobCount: 0,
    errors: [reason],
    attempts,
    jobs: [],
  };
}

function mergeJobs(existingJobs, scrapedJobs, targetCompanyIds) {
  const originalUrls = new Set();
  const byUrl = new Map();
  const added = [];

  for (const job of existingJobs) {
    const key = normalizeUrl(job?.url, job?.url);
    if (!key) continue;
    originalUrls.add(key);
    if (job?.source === "icims" && targetCompanyIds.has(job.companyId)) continue;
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
      ats: "icims",
      atsSlug: result.atsSlug,
    };
  });
}

async function appendScrapeReport(runReport) {
  const existing = await readJsonIfExists(SCRAPE_REPORT_PATH, []);
  const reports = Array.isArray(existing) ? existing : [existing];
  reports.push(runReport);
  await writeFile(SCRAPE_REPORT_PATH, `${JSON.stringify(reports, null, 2)}\n`);
}

function summarizeRun(results, addedJobs, allJobs) {
  const successful = results.filter((result) => result.succeeded);
  const failed = results.filter((result) => !result.succeeded);

  return {
    targetCompanies: results.length,
    companiesSucceeded: successful.length,
    companiesFailed: failed.length,
    totalJobsScraped: results.reduce((sum, result) => sum + result.jobCount, 0),
    totalNewJobsAdded: addedJobs.length,
    totalJobsInFile: allJobs.length,
  };
}

async function main() {
  const careersReport = JSON.parse(await readFile(CAREERS_REPORT_PATH, "utf8"));
  const companies = JSON.parse(await readFile(COMPANIES_PATH, "utf8"));
  const companiesById = new Map(companies.map((company) => [company.id, company]));
  const reportCompanies = Array.isArray(careersReport.companies) ? careersReport.companies : [];
  const targets = reportCompanies
    .filter((company) => company.structureType === "icims")
    .map((reportCompany) => ({ reportCompany, company: companiesById.get(reportCompany.id) }))
    .filter(({ company }) => Boolean(company));
  const results = [];

  for (const { reportCompany, company } of targets) {
    results.push(await scrapeCompany(reportCompany, company));
    await sleep(COMPANY_DELAY_MS);
  }

  const scrapedJobs = dedupeByUrl(results.flatMap((result) => result.jobs));
  const targetCompanyIds = new Set(targets.map(({ company }) => company.id));
  const existingJobs = await readJsonIfExists(JOBS_PATH, []);
  const { merged: allJobs, added: addedJobs } = mergeJobs(Array.isArray(existingJobs) ? existingJobs : [], scrapedJobs, targetCompanyIds);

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
    source: "icims",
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
