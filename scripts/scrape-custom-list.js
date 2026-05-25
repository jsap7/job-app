import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import * as cheerio from "cheerio";

const COMPANIES_PATH = new URL("../data/companies.json", import.meta.url);
const CAREERS_REPORT_PATH = new URL("../data/careers-report.json", import.meta.url);
const JOBS_PATH = new URL("../data/jobs.json", import.meta.url);
const SCRAPE_REPORT_PATH = new URL("../data/scrape-report.json", import.meta.url);

const BATCH_SIZE = 3;
const BATCH_DELAY_MS = 1500;
const REQUEST_TIMEOUT_MS = 10000;
const RETRY_DELAY_MS = 3000;
const MAX_PAGES = 25;
const FETCHED_AT = new Date().toISOString();
const USER_AGENT = "meerko-custom-list-scraper/1.0";

const ROLE_TEXT_PATTERN = /\b(account executive|administrator|advisor|analyst|architect|associate|assistant|backend|barista|cashier|consultant|cook|coordinator|counsel|crew|designer|developer|director|driver|editor|engineer|executive|frontend|full[- ]stack|head|intern|lead|manager|mechanic|nurse|pharmacist|principal|producer|qa|recruiter|representative|scientist|specialist|sre|staff|supervisor|technician|warehouse|writer)\b/i;
const JOB_HREF_PATTERN = /\/(?:job|jobs|careers|career|position|positions|opening|openings|role|roles)\b|jobId=|job_id=|gh_jid=|req(?:uisition)?(?:Id|id)?=|ashby_jid=|lever-origin/i;
const GENERIC_TITLE_PATTERN = /^(apply|apply now|all jobs|all open positions|benefits|browse jobs|career|careers|contact sales|current openings|early talent|explore jobs|explore roles|find out more|get started|job|jobs|job search|learn more|life at\b|locations?|login|open positions|open roles|our benefits|our culture|our teams?|privacy|privacy notice|read the article|recruitment fraud|saved jobs|search jobs|see jobs|see open positions|see role|students?|teams?|view all openings|view job|view jobs|view open positions|view role|where we work|why join)\b/i;
const NON_JOB_TITLE_PATTERN = /\b(benefits|blog|culture|diversity|fraud|how we work|job applicant privacy|life at|our story|privacy notice|recruitment fraud|saved jobs|sign in|talent community)\b/i;
const GENERIC_PATHS = new Set([
  "",
  "/career",
  "/careers",
  "/jobs",
  "/job",
  "/roles",
  "/open-roles",
  "/openings",
  "/open-positions",
  "/positions",
  "/career/jobs",
  "/careers/jobs",
  "/careers/search",
  "/jobs/search",
  "/company/careers",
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
    .replace(/\s+/g, " ")
    .replace(/\s+([,;:])/g, "$1")
    .trim();
}

function compactText(value, max = 180) {
  const text = cleanText(value);
  if (!text || text.length > max) return null;
  return text;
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

async function fetchHtml(url) {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

    try {
      const response = await fetch(url, {
        redirect: "follow",
        signal: controller.signal,
        headers: {
          "Accept": "text/html,application/xhtml+xml",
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

      const body = response.status === 200 ? await response.text() : "";
      clearTimeout(timeout);

      return {
        ok: response.status === 200,
        status: response.status,
        finalUrl: response.url,
        body,
        attempts: attempt + 1,
      };
    } catch (error) {
      clearTimeout(timeout);
      return {
        ok: false,
        status: null,
        finalUrl: url,
        body: "",
        attempts: attempt + 1,
        error: error?.name === "AbortError" ? "timeout" : error?.message || "fetch failed",
      };
    }
  }

  return {
    ok: false,
    status: null,
    finalUrl: url,
    body: "",
    attempts: 2,
    error: "fetch failed",
  };
}

function safeSelect($, root, selector) {
  if (!selector) return $();

  try {
    return root ? $(root).find(selector) : $(selector);
  } catch {
    return $();
  }
}

function elementMatches($, element, selector) {
  if (!selector || !element) return false;

  try {
    return $(element).is(selector);
  } catch {
    return false;
  }
}

function isGenericUrl(urlString) {
  try {
    const url = new URL(urlString);
    const path = url.pathname.replace(/\/+$/g, "").toLowerCase();
    if (GENERIC_PATHS.has(path)) return true;
    if (/\/(?:areas?|blog|benefits|category|contact|culture|diversity|events?|fraud|how-we|intern-program|internships?|life-at|login|privacy|programs?|saved-jobs|solutions|talent-areas|teams?|locations?)(?:\/|$)/i.test(path)) return true;
    return false;
  } catch {
    return true;
  }
}

function titleFromUrl(urlString) {
  try {
    const url = new URL(urlString);
    const segments = url.pathname.split("/").filter(Boolean);
    let segment = segments.at(-1) || "";
    if (/^\d+$/.test(segment) && segments.length > 1) segment = segments.at(-2);
    if (/^[a-f0-9-]{12,}$/i.test(segment) && segments.length > 1) segment = segments.at(-2);
    if (!segment || GENERIC_PATHS.has(`/${segment.toLowerCase()}`)) return null;

    const words = segment
      .replace(/\.[a-z0-9]+$/i, "")
      .replace(/[-_+]+/g, " ")
      .replace(/\s+/g, " ")
      .trim();

    if (!words || words.length < 4 || !/[a-z]/i.test(words)) return null;
    return words.replace(/\b\w/g, (char) => char.toUpperCase());
  } catch {
    return null;
  }
}

function isLikelyJobUrl(urlString, title = "") {
  try {
    const url = new URL(urlString);
    const path = url.pathname.toLowerCase();
    const query = url.search;
    const host = url.hostname.toLowerCase();
    const pathAndQuery = `${path}${query}`;
    const titleOrSlug = `${title} ${titleFromUrl(urlString) || ""}`;

    if (isGenericUrl(urlString)) return false;
    if (url.searchParams.has("department") || url.searchParams.has("team") || url.searchParams.has("category")) return false;
    if (/\/(?:blog|contact|culture|events?|programs?|solutions|teams?|locations?)\//i.test(path)) return false;
    if (/program/i.test(path) && !/(program[-/]?(manager|lead|director|coordinator|specialist)|manager[-/]?program)/i.test(path)) return false;
    if (/[?&](?:jobId|job_id|gh_jid|ashby_jid|lever-origin|req(?:uisition)?(?:Id|id)?)=/i.test(query)) return true;

    const hasId = /\b[a-f0-9]{8}-[a-f0-9-]{13,}\b/i.test(path) || /\b\d{5,}\b/.test(path);
    const hasJobNamespace = /\/(?:job|jobs|position|positions|opening|openings|role|roles)\//i.test(path);
    const hasCareersOpeningNamespace = /\/careers?\/(?:job|jobs|openings?|positions?|roles?)\//i.test(path);
    const hostLooksCareer = /(^|\.)careers?\.|jobs?\./i.test(host);

    if (hasCareersOpeningNamespace) return true;
    if (hasJobNamespace && (hasId || ROLE_TEXT_PATTERN.test(titleOrSlug))) return true;
    if (/\/careers?\//i.test(path) && hasId) return true;
    if (/\/careers?\//i.test(path) && ROLE_TEXT_PATTERN.test(titleOrSlug) && path.split("/").filter(Boolean).length >= 3) return true;
    if (hostLooksCareer && hasId && ROLE_TEXT_PATTERN.test(titleOrSlug)) return true;
    return false;
  } catch {
    return false;
  }
}

function isLikelyJobTitle(title, url) {
  const text = cleanText(title);
  if (!text || text.length < 4 || text.length > 160) return false;
  if (!isLikelyJobUrl(url, text)) return false;
  if (GENERIC_TITLE_PATTERN.test(text)) return false;
  if (NON_JOB_TITLE_PATTERN.test(text) && !ROLE_TEXT_PATTERN.test(text)) return false;
  if (ROLE_TEXT_PATTERN.test(text)) return true;
  return text.split(/\s+/).length >= 2 && ROLE_TEXT_PATTERN.test(titleFromUrl(url) || "");
}

function textFromFirst($, root, selectors) {
  for (const selector of selectors) {
    const text = compactText(safeSelect($, root, selector).first().text());
    if (text) return text;
  }

  return null;
}

function extractPostedAt($, root) {
  const datetime = safeSelect($, root, "time[datetime]").first().attr("datetime");
  if (datetime) return datetime;

  const timeText = compactText(safeSelect($, root, "time").first().text());
  if (timeText) return timeText;

  const text = cleanText($(root).text());
  const match = text.match(/\b(?:posted\s*)?(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+\d{1,2},?\s+\d{4}\b|\b\d{1,2}\/\d{1,2}\/\d{2,4}\b/i);
  return match ? match[0] : null;
}

function extractLinkElement($, container, fingerprint) {
  const $container = $(container);
  const candidates = [];

  if ($container.is("a[href]")) candidates.push(container);

  const fpLinks = safeSelect($, container, fingerprint?.linkSelector).toArray();
  candidates.push(...fpLinks);

  const fpTitleLinks = safeSelect($, container, fingerprint?.titleSelector).filter("a[href]").toArray();
  candidates.push(...fpTitleLinks);

  const jobLinks = safeSelect($, container, 'a[href*="/job"], a[href*="/careers"], a[href*="/career"], a[href*="/position"], a[href*="/opening"], a[href*="/role"], a[href*="jobId="], a[href*="job_id="], a[href*="gh_jid="]').toArray();
  candidates.push(...jobLinks);

  const allLinks = safeSelect($, container, "a[href]").toArray();
  candidates.push(...allLinks);

  return candidates.find((element) => {
    const href = $(element).attr("href");
    const text = cleanText($(element).text() || $(element).attr("aria-label") || $(element).attr("title"));
    const url = normalizeUrl(href, "https://example.com/");
    return url && isLikelyJobUrl(url, text) && !GENERIC_TITLE_PATTERN.test(text);
  }) || null;
}

function extractTitle($, container, linkElement, fingerprint) {
  const $container = $(container);
  const titleCandidates = [];

  if (fingerprint?.titleSelector) {
    if (elementMatches($, container, fingerprint.titleSelector)) {
      titleCandidates.push($container.text());
    }
    titleCandidates.push(...safeSelect($, container, fingerprint.titleSelector).toArray().map((element) => $(element).text()));
  }

  if (linkElement) {
    const $link = $(linkElement);
    titleCandidates.push($link.text(), $link.attr("aria-label"), $link.attr("title"));
    titleCandidates.push(titleFromUrl(normalizeUrl($link.attr("href"), "https://example.com/")));
  }

  titleCandidates.push(
    textFromFirst($, container, [
      "[class*=\"title\"]",
      "[class*=\"job-title\"]",
      "[class*=\"role-title\"]",
      "[data-testid*=\"title\"]",
      "h1",
      "h2",
      "h3",
      "h4",
    ]),
    $container.clone().children("span,div,p").first().text(),
    $container.text(),
  );

  return titleCandidates
    .map((value) => compactText(value, 160))
    .filter(Boolean)
    .find((value) => !GENERIC_TITLE_PATTERN.test(value)) || null;
}

function extractLocation($, container, fingerprint) {
  if (fingerprint?.locationSelector) {
    const fromFingerprint = compactText(safeSelect($, container, fingerprint.locationSelector).first().text(), 140);
    if (fromFingerprint) return fromFingerprint;
  }

  return textFromFirst($, container, [
    "[class*=\"location\"]",
    "[data-testid*=\"location\"]",
    "[aria-label*=\"location\"]",
    "[class*=\"office\"]",
    "[class*=\"city\"]",
    "[class*=\"remote\"]",
  ]);
}

function extractDepartment($, container) {
  return textFromFirst($, container, [
    "[class*=\"department\"]",
    "[data-testid*=\"department\"]",
    "[class*=\"team\"]",
    "[data-testid*=\"team\"]",
    "[class*=\"category\"]",
  ]);
}

function jobFromContainer($, container, company, baseUrl, fingerprint) {
  const linkElement = extractLinkElement($, container, fingerprint);
  if (!linkElement) return null;

  const url = normalizeUrl($(linkElement).attr("href"), baseUrl);
  if (!url) return null;

  const title = extractTitle($, container, linkElement, fingerprint);
  if (!isLikelyJobTitle(title, url)) return null;

  const location = extractLocation($, container, fingerprint);
  const department = extractDepartment($, container);
  const postedAt = extractPostedAt($, container);
  const combinedText = `${title} ${location || ""} ${department || ""} ${$(container).text()}`;

  return {
    id: `${company.id}-${slugify(title)}-${hashUrl(url)}`,
    companyId: company.id,
    title,
    url,
    location,
    department,
    remote: /\bremote\b/i.test(combinedText),
    postedAt,
    fetchedAt: FETCHED_AT,
    source: "custom_list",
  };
}

function jobsFromSelector($, selector, company, baseUrl, fingerprint = null) {
  const containers = safeSelect($, null, selector).toArray();
  const jobs = containers
    .map((container) => jobFromContainer($, container, company, baseUrl, fingerprint))
    .filter(Boolean);

  return dedupeByUrl(jobs);
}

function jobsFromElements($, elements, company, baseUrl, fingerprint = null) {
  const jobs = elements
    .map((element) => jobFromContainer($, element, company, baseUrl, fingerprint))
    .filter(Boolean);

  return dedupeByUrl(jobs);
}

function extractionCandidates($, company, pageUrl, fingerprint) {
  const candidates = [];

  if (fingerprint?.jobContainerSelector) {
    candidates.push({
      name: "fingerprint",
      selector: fingerprint.jobContainerSelector,
      jobs: jobsFromSelector($, fingerprint.jobContainerSelector, company, pageUrl, fingerprint),
    });
  }

  const selectorFallbacks = [
    "[data-job-id], [data-jobid], [data-job]",
    ".job-listing, .job-item, .job-row, .opening",
  ];

  for (const selector of selectorFallbacks) {
    candidates.push({
      name: selector,
      selector,
      jobs: jobsFromSelector($, selector, company, pageUrl),
    });
  }

  const liWithJobLinks = $("li").toArray().filter((element) => {
    return safeSelect($, element, 'a[href*="/job"], a[href*="/careers"], a[href*="/career"], a[href*="/position"], a[href*="/opening"], a[href*="/role"]').length > 0;
  });
  candidates.push({
    name: 'li:has(a[href*="/job|/careers|/position|/opening|/role"])',
    selector: 'li:has(a[href*="/job"]), li:has(a[href*="/careers"]), li:has(a[href*="/position"])',
    jobs: jobsFromElements($, liWithJobLinks, company, pageUrl),
  });

  const tableRows = $("tr").toArray().filter((element) => safeSelect($, element, "a[href]").length > 0);
  candidates.push({
    name: "tr:has(a[href])",
    selector: "tr:has(a[href])",
    jobs: jobsFromElements($, tableRows, company, pageUrl),
  });

  const anchors = $('a[href*="/job"], a[href*="/careers/"], a[href*="/career/"], a[href*="/position"], a[href*="/opening"], a[href*="/role"]').toArray();
  candidates.push({
    name: 'a[href*="/job|/careers|/position|/opening|/role"]',
    selector: 'a[href*="/job"], a[href*="/careers/"], a[href*="/position"], a[href*="/opening"], a[href*="/role"]',
    jobs: jobsFromElements($, anchors, company, pageUrl),
  });

  return candidates;
}

function extractJobs($, company, pageUrl, fingerprint) {
  const candidates = extractionCandidates($, company, pageUrl, fingerprint);
  const firstWithJobs = candidates.find((candidate) => candidate.jobs.length > 0);

  if (!firstWithJobs) {
    return {
      jobs: [],
      selectorsUsed: [],
      selectorDiagnostics: candidates.map((candidate) => ({
        selector: candidate.selector,
        jobCount: 0,
      })),
    };
  }

  return {
    jobs: firstWithJobs.jobs,
    selectorsUsed: [firstWithJobs.selector],
    selectorDiagnostics: candidates.map((candidate) => ({
      selector: candidate.selector,
      jobCount: candidate.jobs.length,
    })),
  };
}

function nextPageUrl(baseUrl, pattern, pageIndex) {
  if (pageIndex === 0) return baseUrl;

  const url = new URL(baseUrl);
  if (pattern === "?skip=") {
    url.searchParams.set("skip", String(pageIndex * 100));
    return url.toString();
  }

  if (pattern === "?page=") {
    url.searchParams.set("page", String(pageIndex + 1));
    return url.toString();
  }

  if (pattern === "?p=") {
    url.searchParams.set("p", String(pageIndex + 1));
    return url.toString();
  }

  if (pattern === "?start=") {
    url.searchParams.set("start", String(pageIndex * 20));
    return url.toString();
  }

  return pageIndex === 0 ? baseUrl : null;
}

function supportsPagination(pattern) {
  return ["?skip=", "?page=", "?p=", "?start="].includes(pattern);
}

async function scrapeCompany(company) {
  const jobsByUrl = new Map();
  const pageReports = [];
  const selectorsUsed = new Set();
  const errors = [];
  const pattern = company.paginationPattern || "none";
  const paginated = supportsPagination(pattern);
  let previousPageUrls = null;
  let pagesScraped = 0;
  let pagesFetched = 0;

  for (let pageIndex = 0; pageIndex < (paginated ? MAX_PAGES : 1); pageIndex += 1) {
    const pageUrl = nextPageUrl(company.careersUrl, pattern, pageIndex);
    if (!pageUrl) break;

    const response = await fetchHtml(pageUrl);
    pagesFetched += 1;

    if (!response.ok) {
      const reason = response.error || `HTTP ${response.status}`;
      errors.push(`${pageUrl}: ${reason}`);
      if (pageIndex === 0) break;
      continue;
    }

    const $ = cheerio.load(response.body);
    const extracted = extractJobs($, company, response.finalUrl, company.fingerprint || {});
    for (const selector of extracted.selectorsUsed) selectorsUsed.add(selector);

    const pageUrls = new Set(extracted.jobs.map((job) => job.url));
    let newJobCount = 0;
    for (const job of extracted.jobs) {
      if (jobsByUrl.has(job.url)) continue;
      jobsByUrl.set(job.url, job);
      newJobCount += 1;
    }

    pageReports.push({
      pageUrl,
      finalUrl: response.finalUrl,
      jobCount: extracted.jobs.length,
      newJobCount,
      selectorsUsed: extracted.selectorsUsed,
      selectorDiagnostics: extracted.selectorDiagnostics,
    });

    if (newJobCount > 0) pagesScraped += 1;

    if (!paginated) break;
    if (newJobCount === 0) break;
    if (previousPageUrls && pageUrls.size === previousPageUrls.size && [...pageUrls].every((url) => previousPageUrls.has(url))) break;
    previousPageUrls = pageUrls;
  }

  const jobs = [...jobsByUrl.values()];
  if (jobs.length === 0 && errors.length === 0) errors.push("no job listings found");
  if (!paginated && !["none", "load_more", "cursor"].includes(pattern)) errors.push(`unsupported pagination pattern: ${pattern}`);
  if (["load_more", "cursor"].includes(pattern)) errors.push(`pagination pattern ${pattern} is not directly page-addressable; scraped first page only`);

  const succeeded = jobs.length > 0;
  const paginationLabel = pattern === "none" ? "none" : pattern;

  console.log(`${succeeded ? "✓" : "✗"} ${company.name} — ${jobs.length} jobs — ${pagesScraped} pages — ${paginationLabel} pagination`);

  return {
    id: company.id,
    name: company.name,
    careersUrl: company.careersUrl,
    paginationPattern: pattern,
    succeeded,
    jobCount: jobs.length,
    pagesScraped,
    pagesFetched,
    selectorsUsed: [...selectorsUsed],
    errors,
    jobs,
    pageReports,
  };
}

function mergeJobs(existingJobs, scrapedJobs, targetCompanyIds) {
  const byUrl = new Map();

  for (const job of existingJobs) {
    if (job?.source === "custom_list" && targetCompanyIds.has(job.companyId)) continue;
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

function updateCompanies(companies, targetCompanyIds, successfulResults) {
  const byId = new Map(successfulResults.map((result) => [result.id, result]));

  return companies.map((company) => {
    const result = byId.get(company.id);
    if (!result) {
      if (targetCompanyIds.has(company.id) && company.ats === "custom" && company.atsSlug == null) {
        return {
          ...company,
          careersUrl: null,
          ats: null,
          atsSlug: null,
        };
      }

      return company;
    }

    return {
      ...company,
      careersUrl: result.careersUrl,
      ats: "custom",
      atsSlug: null,
    };
  });
}

async function main() {
  const report = JSON.parse(await readFile(CAREERS_REPORT_PATH, "utf8"));
  const companies = report.companies.filter((company) => company.structureType === "custom_list");
  const results = [];

  for (let index = 0; index < companies.length; index += BATCH_SIZE) {
    const batch = companies.slice(index, index + BATCH_SIZE);

    for (const company of batch) {
      results.push(await scrapeCompany(company));
    }

    if (index + BATCH_SIZE < companies.length) {
      await sleep(BATCH_DELAY_MS);
    }
  }

  const successful = results.filter((result) => result.succeeded);
  const failed = results.filter((result) => !result.succeeded);
  const scrapedJobs = results.flatMap((result) => result.jobs);
  const targetCompanyIds = new Set(companies.map((company) => company.id));
  const existingJobs = await readJsonIfExists(JOBS_PATH, []);
  const allJobs = mergeJobs(Array.isArray(existingJobs) ? existingJobs : [], scrapedJobs, targetCompanyIds);
  const currentCompanies = JSON.parse(await readFile(COMPANIES_PATH, "utf8"));
  const updatedCompanies = updateCompanies(currentCompanies, targetCompanyIds, successful);
  const scrapeReport = {
    generatedAt: FETCHED_AT,
    summary: {
      targetCompanies: companies.length,
      companiesSucceeded: successful.length,
      companiesFailed: failed.length,
      totalJobsScraped: dedupeByUrl(scrapedJobs).length,
      totalJobsInFile: allJobs.length,
    },
    companies: results.map(({ jobs, ...result }) => ({
      ...result,
      sampleJobs: jobs.slice(0, 5).map((job) => ({
        title: job.title,
        url: job.url,
        location: job.location,
      })),
    })),
  };

  await writeFile(JOBS_PATH, `${JSON.stringify(allJobs, null, 2)}\n`);
  await writeFile(COMPANIES_PATH, `${JSON.stringify(updatedCompanies, null, 2)}\n`);
  await writeFile(SCRAPE_REPORT_PATH, `${JSON.stringify(scrapeReport, null, 2)}\n`);

  console.log("");
  console.log("Summary");
  console.log(`Total jobs scraped: ${scrapeReport.summary.totalJobsScraped}`);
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
