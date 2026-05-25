import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { chromium } from "playwright";

const COMPANIES_PATH = new URL("../data/companies.json", import.meta.url);
const CAREERS_REPORT_PATH = new URL("../data/careers-report.json", import.meta.url);
const JOBS_PATH = new URL("../data/jobs.json", import.meta.url);
const SCRAPE_REPORT_PATH = new URL("../data/scrape-report.json", import.meta.url);

const FETCHED_AT = new Date().toISOString();
const MAX_PAGES = 20;
const NAVIGATION_TIMEOUT_MS = 30000;
const NETWORK_IDLE_TIMEOUT_MS = 15000;
const PAGE_SETTLE_MS = 2000;
const USER_AGENT = "meerko-js-rendered-scraper/1.0";

const TARGET_COMPANY_IDS = new Set([
  "spotify",
  "palantir",
  "qualcomm",
  "soundcloud",
  "wix",
  "airtable",
  "jetbrains",
  "geico",
]);

const OVERRIDES = {
  spotify: {
    careersUrl: "https://www.lifeatspotify.com/jobs",
    extractor: scrapeSpotify,
  },
  palantir: {
    careersUrl: "https://www.palantir.com/careers/open-positions/",
    extractor: scrapePalantir,
  },
  qualcomm: {
    careersUrl: "https://careers.qualcomm.com/careers",
    extractor: scrapeQualcomm,
  },
  soundcloud: {
    careersUrl: "https://soundcloud.com/company/careers",
  },
  wix: {
    careersUrl: "https://careers.wix.com/positions",
    extractor: scrapeWix,
  },
  airtable: {
    careersUrl: "https://airtable.com/careers/roles",
    extractor: scrapeAirtable,
  },
  jetbrains: {
    careersUrl: "https://job-boards.eu.greenhouse.io/jetbrains",
  },
  geico: {
    careersUrl: "https://geico.wd1.myworkdayjobs.com/External",
    extractor: scrapeGeico,
  },
};

const JOB_LIKE_SELECTOR = [
  '[data-testid*="job" i]',
  '[data-testid*="listing" i]',
  '[data-automation-id*="job" i]',
  '[class*="job-listing" i]',
  '[class*="jobListing"]',
  '[class*="job-item" i]',
  '[class*="job-card" i]',
  '[class*="job-post" i]',
  'a[href*="/job"]',
  'a[href*="/jobs/"]',
  'a[href*="/careers/"]',
  'a[href*="/position"]',
  'a[href*="/opening"]',
  'a[href*="/role"]',
  'a[href*="job-boards.greenhouse.io"]',
  'a[href*="jobs.lever.co"]',
  'a[href*="myworkdayjobs.com"]',
].join(", ");

const ROLE_TEXT_PATTERN = /\b(account|administrator|advisor|agent|analyst|architect|associate|backend|business|claims|client|cloud|consultant|counsel|customer|data|designer|developer|director|engineer|executive|finance|frontend|full[- ]stack|growth|intern|lead|legal|machine learning|manager|marketing|operations|people|principal|product|program|project|qa|quality|recruit|research|sales|scientist|security|senior|software|solutions|specialist|staff|strategy|success|support|systems|technical|technician)\b/i;
const GENERIC_TITLE_PATTERN = /^(about|all jobs|all open positions|apply|apply now|back to jobs|benefits|career|careers|create alert|find your role|job|jobs|learn more|login|open positions|open roles|privacy|read more|search|search jobs|see open jobs|see open roles|show less|show more|skip to content|teams?|view all roles)$/i;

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

function isGenericTitle(value) {
  const text = cleanText(value);
  return !text || text.length < 4 || text.length > 180 || GENERIC_TITLE_PATTERN.test(text);
}

function isLikelyJobTitle(value) {
  const text = cleanText(value);
  if (isGenericTitle(text)) return false;
  return text.length >= 4;
}

function isLikelyJobUrl(value) {
  try {
    const url = new URL(value);
    const host = url.hostname.toLowerCase();
    const path = url.pathname.toLowerCase().replace(/\/+$/, "");

    if (/job-boards\.greenhouse\.io|jobs\.lever\.co|myworkdayjobs\.com|jobs\.smartrecruiters\.com/.test(host)) return true;
    if (/\/(?:job|jobs|position|positions|opening|openings|role|roles)\//i.test(path)) return true;
    if (/\/careers\/job/i.test(path)) return true;
    return false;
  } catch {
    return false;
  }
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
    source: "js_rendered",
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

async function fetchJsonFromPage(page, url, options = {}) {
  return page.evaluate(async ({ requestUrl, requestOptions }) => {
    const response = await fetch(requestUrl, requestOptions);
    const text = await response.text();

    try {
      return {
        ok: response.ok,
        status: response.status,
        json: JSON.parse(text),
        text,
      };
    } catch {
      return {
        ok: response.ok,
        status: response.status,
        json: null,
        text,
      };
    }
  }, { requestUrl: url, requestOptions: options });
}

async function settlePage(page, url) {
  await page.goto(url, { waitUntil: "domcontentloaded", timeout: NAVIGATION_TIMEOUT_MS });

  try {
    await page.waitForLoadState("networkidle", { timeout: NETWORK_IDLE_TIMEOUT_MS });
    return { networkIdle: true, fallbackWait: false };
  } catch {
    try {
      await page.locator(JOB_LIKE_SELECTOR).first().waitFor({ state: "attached", timeout: NETWORK_IDLE_TIMEOUT_MS });
      return { networkIdle: false, fallbackWait: true };
    } catch {
      return { networkIdle: false, fallbackWait: false };
    }
  } finally {
    await page.waitForTimeout(PAGE_SETTLE_MS);
  }
}

async function extractGenericJobs(page, company) {
  const extracted = await page.evaluate(() => {
    const selectorOrder = [
      {
        name: "data-testid job/listing",
        selector: '[data-testid*="job" i], [data-testid*="listing" i], [data-automation-id*="job" i], [data-qa*="job" i]',
        elements: () => [...document.querySelectorAll('[data-testid*="job" i], [data-testid*="listing" i], [data-automation-id*="job" i], [data-qa*="job" i]')],
      },
      {
        name: "class job-listing/job-item",
        selector: '[class*="job-listing" i], [class*="jobListing"], [class*="job-item" i], [class*="job-card" i], [class*="job-post" i]',
        elements: () => [...document.querySelectorAll('[class*="job-listing" i], [class*="jobListing"], [class*="job-item" i], [class*="job-card" i], [class*="job-post" i]')],
      },
      {
        name: "li:has(a) in list with more than 5 items",
        selector: "li:has(a) within a container that has more than 5 items",
        elements: () => {
          const results = [];
          const containers = [...document.querySelectorAll('ul, ol, tbody, [role="list"], [class*="list" i], [class*="results" i], [class*="posts" i]')];

          for (const container of containers) {
            const items = [...container.children].filter((child) => {
              return child.matches('li, tr, [role="listitem"], [class*="item" i], [class*="row" i]') && child.querySelector("a[href]");
            });
            if (items.length > 5) results.push(...items);
          }

          return results;
        },
      },
      {
        name: "job-like anchors",
        selector: 'a[href*="/job"], a[href*="/careers/"], a[href*="/position"], a[href*="/opening"], a[href*="/role"]',
        elements: () => [...document.querySelectorAll('a[href*="/job"], a[href*="/jobs/"], a[href*="/careers/"], a[href*="/career/"], a[href*="/position"], a[href*="/opening"], a[href*="/role"], a[href*="job-boards.greenhouse.io"], a[href*="jobs.lever.co"], a[href*="myworkdayjobs.com"], a[href*="jobs.smartrecruiters.com"]')],
      },
    ];

    const clean = (value) => String(value || "").replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim();
    const genericTitle = /^(about|all jobs|all open positions|apply|apply now|back to jobs|benefits|career|careers|create alert|find your role|job|jobs|learn more|login|open positions|open roles|privacy|read more|search|search jobs|see open jobs|see open roles|show less|show more|skip to content|teams?|view all roles)$/i;
    const roleText = /\b(account|administrator|advisor|agent|analyst|architect|associate|backend|business|claims|client|cloud|consultant|counsel|customer|data|designer|developer|director|engineer|executive|finance|frontend|full[- ]stack|growth|intern|lead|legal|machine learning|manager|marketing|operations|people|principal|product|program|project|qa|quality|recruit|research|sales|scientist|security|senior|software|solutions|specialist|staff|strategy|success|support|systems|technical|technician)\b/i;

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

    function likelyJobUrl(href) {
      const normalized = normalize(href);
      if (!normalized) return false;
      const url = new URL(normalized);
      const host = url.hostname.toLowerCase();
      const path = url.pathname.toLowerCase().replace(/\/+$/, "");

      if (/job-boards\.greenhouse\.io|jobs\.lever\.co|myworkdayjobs\.com|jobs\.smartrecruiters\.com/.test(host)) return true;
      if (/\/(?:job|jobs|position|positions|opening|openings|role|roles)\//i.test(path)) return true;
      if (/\/careers\/job/i.test(path)) return true;
      return false;
    }

    function textFromFirst(root, selectors) {
      for (const selector of selectors) {
        const element = root.querySelector(selector);
        const text = clean(element?.innerText || element?.textContent);
        if (text) return text;
      }

      return null;
    }

    function closestContainer(element) {
      if (!element) return null;
      return element.closest('[class*="job-listing" i], [class*="job-item" i], [class*="job-card" i], [class*="job-post" i], li, tr, article, [role="listitem"]') || element;
    }

    function linkForElement(element) {
      const candidates = [];
      if (element.matches?.("a[href]")) candidates.push(element);
      candidates.push(...element.querySelectorAll?.("a[href]") || []);

      return candidates.find((candidate) => {
        const href = candidate.getAttribute("href");
        const text = clean(candidate.innerText || candidate.getAttribute("aria-label") || candidate.getAttribute("title"));
        return likelyJobUrl(href) && !genericTitle.test(text);
      }) || candidates.find((candidate) => likelyJobUrl(candidate.getAttribute("href"))) || null;
    }

    function titleForElement(element, link) {
      const container = closestContainer(element);
      const values = [
        textFromFirst(container, [
          '[data-automation-id="jobTitle"]',
          '[data-testid*="title" i]',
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
      ];

      return values.find((value) => value && value.length >= 4 && value.length <= 180 && !genericTitle.test(value)) || null;
    }

    function headingAbove(element, title) {
      let current = element;

      while (current && current !== document.body) {
        let previous = current.previousElementSibling;

        while (previous) {
          const heading = previous.matches?.("h1,h2,h3,h4,h5,h6")
            ? previous
            : previous.querySelector?.("h1,h2,h3,h4,h5,h6");
          const text = clean(heading?.innerText || heading?.textContent);
          if (text && text !== title && text.length <= 120 && !genericTitle.test(text)) return text;
          previous = previous.previousElementSibling;
        }

        const sectionHeading = current.closest?.("section, article, div")?.querySelector?.("h1,h2,h3,h4,h5,h6");
        const sectionText = clean(sectionHeading?.innerText || sectionHeading?.textContent);
        if (sectionText && sectionText !== title && sectionText.length <= 120 && !genericTitle.test(sectionText)) return sectionText;

        current = current.parentElement;
      }

      return null;
    }

    function locationForElement(element, title, department) {
      const container = closestContainer(element);
      const explicit = textFromFirst(container, [
        '[data-automation-id*="location" i]',
        '[data-testid*="location" i]',
        '[class*="location" i]',
        '[class*="office" i]',
        '[class*="city" i]',
        '[class*="remote" i]',
      ]);
      if (explicit && explicit !== title) return explicit;

      const texts = [...container.querySelectorAll("p, span, div")]
        .map((node) => clean(node.innerText || node.textContent))
        .filter((text, index, values) => {
          if (!text || values.indexOf(text) !== index) return false;
          if (text === title || text === department) return false;
          if (text.length > 160) return false;
          if (/^(apply|new|full time|part time|posted|posted .+ ago)$/i.test(text)) return false;
          return /\b(remote|hybrid|[A-Z][a-z]+,\s*[A-Z]|United States|United Kingdom|Canada|Germany|India|China|Poland|Netherlands|Armenia|Cyprus|Serbia|Spain|France|Singapore|London|Berlin|New York|San Francisco|Remote)\b/.test(text);
        });

      return texts[0] || null;
    }

    function departmentForElement(element, title) {
      const container = closestContainer(element);
      const explicit = textFromFirst(container, [
        '[data-automation-id*="department" i]',
        '[data-testid*="department" i]',
        '[class*="department" i]',
        '[class*="team" i]',
        '[class*="category" i]',
      ]);
      if (explicit && explicit !== title && explicit.length <= 120) return explicit;
      return headingAbove(container, title);
    }

    function jobFromElement(element) {
      const link = linkForElement(element);
      if (!link) return null;

      const url = normalize(link.getAttribute("href"));
      if (!url || !likelyJobUrl(url)) return null;

      const title = titleForElement(element, link);
      if (!title || genericTitle.test(title) || (!roleText.test(title) && title.split(/\s+/).length < 2)) return null;

      const department = departmentForElement(element, title);
      const locationText = locationForElement(element, title, department);
      const combinedText = clean(`${title} ${locationText || ""} ${department || ""} ${closestContainer(element)?.innerText || ""}`);

      return {
        title,
        url,
        location: locationText,
        department,
        remote: /\bremote\b/i.test(combinedText),
      };
    }

    const diagnostics = [];

    for (const candidate of selectorOrder) {
      const elements = [...new Set(candidate.elements())];
      const jobs = [];
      const seen = new Set();

      for (const element of elements) {
        const job = jobFromElement(element);
        if (!job || seen.has(job.url)) continue;
        seen.add(job.url);
        jobs.push(job);
      }

      diagnostics.push({
        selector: candidate.selector,
        jobCount: jobs.length,
      });

      if (jobs.length > 0) {
        return {
          jobs,
          selectorsUsed: [candidate.selector],
          selectorDiagnostics: diagnostics,
        };
      }
    }

    return {
      jobs: [],
      selectorsUsed: [],
      selectorDiagnostics: diagnostics,
    };
  });

  return {
    ...extracted,
    jobs: extracted.jobs
      .map((job) => makeJob(company, { ...job, baseUrl: page.url() }))
      .filter(Boolean),
  };
}

async function currentGenericJobUrls(page) {
  const extracted = await extractGenericJobs(page, { id: "probe" });
  return new Set(extracted.jobs.map((job) => job.url));
}

async function clickPaginationControl(page) {
  const candidates = [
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

    await button.click({ timeout: 10000 });
    await page.waitForTimeout(PAGE_SETTLE_MS);
    return true;
  }

  return false;
}

async function scrollForMoreJobs(page) {
  const before = await currentGenericJobUrls(page);
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await page.waitForTimeout(PAGE_SETTLE_MS);
  const after = await currentGenericJobUrls(page);
  return after.size > before.size;
}

function paginatedUrl(baseUrl, pattern, pageIndex) {
  const url = new URL(baseUrl);

  if (pattern === "page") url.searchParams.set("page", String(pageIndex + 1));
  if (pattern === "skip") url.searchParams.set("skip", String(pageIndex * 100));
  if (pattern === "start") url.searchParams.set("start", String(pageIndex * 20));

  return url.toString();
}

async function scrapeGenericWithPagination(page, company, settleInfo) {
  const jobsByUrl = new Map();
  const selectorsUsed = new Set();
  const pageReports = [];
  const errors = [];
  let pagesScraped = 0;
  let pagesFetched = 1;

  async function absorbCurrentPage(pageUrl, paginationMethod) {
    const extracted = await extractGenericJobs(page, company);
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

  await absorbCurrentPage(company.careersUrl, "initial");

  for (let pageIndex = 1; pageIndex < MAX_PAGES; pageIndex += 1) {
    const clicked = await clickPaginationControl(page);
    if (!clicked) break;

    const newJobs = await absorbCurrentPage(page.url(), "button");
    if (newJobs === 0) break;
    pagesFetched += 1;
  }

  if (jobsByUrl.size > 0 && pageReports.length === 1 && await scrollForMoreJobs(page)) {
    const newJobs = await absorbCurrentPage(page.url(), "infinite_scroll");
    if (newJobs > 0) pagesFetched += 1;
  }

  if (jobsByUrl.size > 0 && pageReports.length === 1) {
    for (const pattern of ["page", "skip", "start"]) {
      const nextUrl = paginatedUrl(company.careersUrl, pattern, 1);
      await settlePage(page, nextUrl);
      pagesFetched += 1;
      const newJobs = await absorbCurrentPage(nextUrl, `url_${pattern}`);
      if (newJobs > 0) {
        for (let pageIndex = 2; pageIndex < MAX_PAGES; pageIndex += 1) {
          await settlePage(page, paginatedUrl(company.careersUrl, pattern, pageIndex));
          pagesFetched += 1;
          const pageNewJobs = await absorbCurrentPage(page.url(), `url_${pattern}`);
          if (pageNewJobs === 0) break;
        }
        break;
      }
    }
  }

  const jobs = [...jobsByUrl.values()];
  if (jobs.length === 0) errors.push("no job listings found after rendered page settled");

  return {
    jobs,
    pagesScraped,
    pagesFetched,
    selectorsUsed: [...selectorsUsed],
    pageReports,
    errors,
    settleInfo,
  };
}

async function scrapeSpotify(page, company, settleInfo) {
  const response = await fetchJsonFromPage(page, "https://api.lifeatspotify.com/wp-json/animal/v1/job/search");
  const results = Array.isArray(response.json?.result) ? response.json.result : [];
  const jobs = results
    .map((item) => makeJob(company, {
      title: item.text,
      url: `https://www.lifeatspotify.com/jobs/${item.id}`,
      location: Array.isArray(item.locations) ? item.locations.map((location) => location.location).filter(Boolean).join(" or ") : null,
      department: item.main_category?.name || item.sub_category?.name || null,
      remoteText: JSON.stringify(item),
    }))
    .filter(Boolean);

  return {
    jobs: dedupeByUrl(jobs),
    pagesScraped: jobs.length > 0 ? 1 : 0,
    pagesFetched: 1,
    selectorsUsed: ["https://api.lifeatspotify.com/wp-json/animal/v1/job/search"],
    pageReports: [{
      pageUrl: company.careersUrl,
      finalUrl: page.url(),
      paginationMethod: "spotify_api",
      jobCount: jobs.length,
      newJobCount: jobs.length,
      selectorsUsed: ["spotify job search api"],
      selectorDiagnostics: [],
    }],
    errors: response.ok ? [] : [`Spotify job search API returned HTTP ${response.status}`],
    settleInfo,
  };
}

async function scrapePalantir(page, company, settleInfo) {
  const rawJobs = await page.evaluate(() => {
    const clean = (value) => String(value || "").replace(/\s+/g, " ").replace(/[→↳]/g, "").trim();

    return [...document.querySelectorAll('a[href*="jobs.lever.co/palantir"]')].map((link) => {
      let listItem = link.closest("li");
      while (listItem && !listItem.querySelector(":scope > button")) {
        listItem = listItem.parentElement?.closest("li");
      }

      const title = clean(listItem?.querySelector(":scope > button")?.textContent || listItem?.textContent);
      const location = clean(link.querySelector("span:last-child")?.textContent || link.textContent);
      const department = clean(listItem?.closest("section")?.querySelector("h2,h3")?.innerText);

      return {
        title,
        url: link.href,
        location,
        department: department && department !== title ? department : null,
      };
    });
  });

  const jobs = rawJobs
    .map((job) => makeJob(company, { ...job, baseUrl: page.url() }))
    .filter(Boolean);

  return {
    jobs: dedupeByUrl(jobs),
    pagesScraped: jobs.length > 0 ? 1 : 0,
    pagesFetched: 1,
    selectorsUsed: ['a[href*="jobs.lever.co/palantir"]'],
    pageReports: [{
      pageUrl: company.careersUrl,
      finalUrl: page.url(),
      paginationMethod: "palantir_job_cards",
      jobCount: jobs.length,
      newJobCount: jobs.length,
      selectorsUsed: ['a[href*="jobs.lever.co/palantir"]'],
      selectorDiagnostics: [],
    }],
    errors: jobs.length > 0 ? [] : ["no Palantir Lever job cards found"],
    settleInfo,
  };
}

async function scrapeQualcomm(page, company, settleInfo) {
  const jobs = [];
  const pageReports = [];
  const errors = [];

  for (let pageIndex = 0; pageIndex < MAX_PAGES; pageIndex += 1) {
    const start = pageIndex * 10;
    const apiUrl = `https://careers.qualcomm.com/api/pcsx/search?domain=qualcomm.com&query=&location=&start=${start}&`;
    const response = await fetchJsonFromPage(page, apiUrl);
    const positions = Array.isArray(response.json?.data?.positions) ? response.json.data.positions : [];

    if (!response.ok) {
      errors.push(`${apiUrl}: HTTP ${response.status}`);
      break;
    }

    const pageJobs = positions
      .map((position) => makeJob(company, {
        title: position.name,
        url: normalizeUrl(position.positionUrl, "https://careers.qualcomm.com/careers"),
        location: Array.isArray(position.locations) ? position.locations.join(" | ") : null,
        department: position.department || null,
        postedAt: position.postedTs ? new Date(position.postedTs * 1000).toISOString() : null,
        remote: /remote/i.test(`${position.workLocationOption || ""} ${position.locationFlexibility || ""}`),
      }))
      .filter(Boolean);

    jobs.push(...pageJobs);
    pageReports.push({
      pageUrl: apiUrl,
      finalUrl: page.url(),
      paginationMethod: "qualcomm_api_start",
      jobCount: pageJobs.length,
      newJobCount: pageJobs.length,
      selectorsUsed: ["Qualcomm /api/pcsx/search"],
      selectorDiagnostics: [],
    });

    if (positions.length === 0 || positions.length < 10) break;
  }

  const uniqueJobs = dedupeByUrl(jobs);

  return {
    jobs: uniqueJobs,
    pagesScraped: pageReports.filter((report) => report.newJobCount > 0).length,
    pagesFetched: pageReports.length,
    selectorsUsed: ["https://careers.qualcomm.com/api/pcsx/search"],
    pageReports,
    errors: uniqueJobs.length > 0 ? errors : [...errors, "no Qualcomm API jobs found"],
    settleInfo,
  };
}

async function scrapeWix(page, company, settleInfo) {
  const jobsByUrl = new Map();
  const pageReports = [];

  async function collectCurrentPage(pageIndex) {
    const rawJobs = await page.evaluate(() => {
      const clean = (value) => String(value || "").replace(/\s+/g, " ").trim();

      return [...document.querySelectorAll('a[href*="/position/"]')]
        .map((link) => {
          const item = link.closest('[role="listitem"].wixui-repeater__item') || link.closest('[role="listitem"]') || link.parentElement;
          const values = [...item.querySelectorAll('[data-testid="richTextElement"]')]
            .map((element) => clean(element.innerText || element.textContent))
            .filter(Boolean);

          return {
            title: values[0],
            location: values[1],
            department: values[2],
            url: link.href,
            remoteText: item.innerText,
          };
        });
    });

    const pageJobs = rawJobs
      .map((job) => makeJob(company, { ...job, baseUrl: page.url() }))
      .filter(Boolean);

    let newJobCount = 0;
    for (const job of pageJobs) {
      if (jobsByUrl.has(job.url)) continue;
      jobsByUrl.set(job.url, job);
      newJobCount += 1;
    }

    pageReports.push({
      pageUrl: page.url(),
      finalUrl: page.url(),
      paginationMethod: pageIndex === 0 ? "wix_repeater" : "wix_next_button",
      jobCount: pageJobs.length,
      newJobCount,
      selectorsUsed: ['a[href*="/position/"]'],
      selectorDiagnostics: [],
    });

    return newJobCount;
  }

  await collectCurrentPage(0);

  for (let pageIndex = 1; pageIndex < MAX_PAGES; pageIndex += 1) {
    const nextButton = page.getByRole("button", { name: /^next$/i }).first();
    if (await nextButton.count().catch(() => 0) === 0) break;
    if (!(await nextButton.isVisible().catch(() => false))) break;
    if (await nextButton.isDisabled().catch(() => false)) break;

    await nextButton.click({ timeout: 10000 });
    await page.waitForTimeout(PAGE_SETTLE_MS);

    const newJobCount = await collectCurrentPage(pageIndex);
    if (newJobCount === 0) break;
  }

  const jobs = [...jobsByUrl.values()];

  return {
    jobs,
    pagesScraped: pageReports.filter((report) => report.newJobCount > 0).length,
    pagesFetched: pageReports.length,
    selectorsUsed: ['a[href*="/position/"]'],
    pageReports,
    errors: jobs.length > 0 ? [] : ["no Wix repeater job items found"],
    settleInfo,
  };
}

async function scrapeAirtable(page, company, settleInfo) {
  const rawJobs = await page.evaluate(() => {
    const listings = window.initData?.jobListings || {};

    return Object.entries(listings).flatMap(([departmentName, jobs]) => {
      if (!Array.isArray(jobs)) return [];

      return jobs.map((job) => ({
        title: job.title,
        url: `https://job-boards.greenhouse.io/airtable/jobs/${job.id}`,
        location: Array.isArray(job.offices) ? job.offices.map((office) => office.name).filter(Boolean).join(" | ") : null,
        department: job.departments?.[0]?.name || departmentName,
      }));
    });
  });

  const jobs = rawJobs
    .map((job) => makeJob(company, { ...job, baseUrl: page.url() }))
    .filter(Boolean);

  return {
    jobs: dedupeByUrl(jobs),
    pagesScraped: jobs.length > 0 ? 1 : 0,
    pagesFetched: 1,
    selectorsUsed: ["window.initData.jobListings"],
    pageReports: [{
      pageUrl: company.careersUrl,
      finalUrl: page.url(),
      paginationMethod: "airtable_init_data",
      jobCount: jobs.length,
      newJobCount: jobs.length,
      selectorsUsed: ["window.initData.jobListings"],
      selectorDiagnostics: [],
    }],
    errors: jobs.length > 0 ? [] : ["no Airtable initData job listings found"],
    settleInfo,
  };
}

async function scrapeGeico(page, company, settleInfo) {
  const jobs = [];
  const pageReports = [];
  const errors = [];
  let total = null;

  for (let pageIndex = 0; pageIndex < MAX_PAGES; pageIndex += 1) {
    const offset = pageIndex * 20;
    const apiUrl = "https://geico.wd1.myworkdayjobs.com/wday/cxs/geico/External/jobs";
    const response = await fetchJsonFromPage(page, apiUrl, {
      method: "POST",
      headers: {
        accept: "application/json",
        "content-type": "application/json",
      },
      body: JSON.stringify({
        appliedFacets: {},
        limit: 20,
        offset,
        searchText: "",
      }),
    });

    if (!response.ok) {
      errors.push(`${apiUrl} offset ${offset}: HTTP ${response.status}`);
      break;
    }

    const postings = Array.isArray(response.json?.jobPostings) ? response.json.jobPostings : [];
    if (typeof response.json?.total === "number" && response.json.total > 0) {
      total = response.json.total;
    }

    const pageJobs = postings
      .map((posting) => makeJob(company, {
        title: posting.title,
        url: normalizeUrl(`/en-US/External${posting.externalPath}`, "https://geico.wd1.myworkdayjobs.com"),
        location: [posting.locationsText, posting.remoteType].filter(Boolean).join(" | ") || null,
        department: posting.timeType || null,
        postedAt: posting.postedOn || null,
        remote: /remote/i.test(`${posting.title || ""} ${posting.locationsText || ""} ${posting.remoteType || ""}`),
      }))
      .filter(Boolean);

    jobs.push(...pageJobs);
    pageReports.push({
      pageUrl: `${apiUrl}#offset=${offset}`,
      finalUrl: page.url(),
      paginationMethod: "workday_api_offset",
      jobCount: pageJobs.length,
      newJobCount: pageJobs.length,
      selectorsUsed: ["Workday /wday/cxs/geico/External/jobs"],
      selectorDiagnostics: [],
    });

    if (postings.length === 0 || postings.length < 20 || (total && jobs.length >= total)) break;
  }

  const uniqueJobs = dedupeByUrl(jobs);

  return {
    jobs: uniqueJobs,
    pagesScraped: pageReports.filter((report) => report.newJobCount > 0).length,
    pagesFetched: pageReports.length,
    selectorsUsed: ["https://geico.wd1.myworkdayjobs.com/wday/cxs/geico/External/jobs"],
    pageReports,
    errors: uniqueJobs.length > 0 ? errors : [...errors, "no GEICO Workday jobs found"],
    settleInfo,
  };
}

async function scrapeCompany(browser, companyFromReport) {
  const override = OVERRIDES[companyFromReport.id] || {};
  const company = {
    ...companyFromReport,
    careersUrl: override.careersUrl || companyFromReport.careersUrl,
  };
  const page = await browser.newPage({
    userAgent: USER_AGENT,
    viewport: { width: 1440, height: 1200 },
  });

  page.setDefaultTimeout(15000);

  try {
    const settleInfo = await settlePage(page, company.careersUrl);
    const scraper = override.extractor || scrapeGenericWithPagination;
    const result = await scraper(page, company, settleInfo);
    const jobs = dedupeByUrl(result.jobs);
    const succeeded = jobs.length > 0;
    const errors = succeeded ? result.errors || [] : (result.errors?.length ? result.errors : ["no job listings found"]);

    console.log(`${succeeded ? "✓" : "✗"} ${company.name} — ${jobs.length} jobs — ${result.pagesScraped || 0} pages`);

    return {
      id: company.id,
      name: company.name,
      careersUrl: company.careersUrl,
      requestedUrl: companyFromReport.careersUrl,
      finalUrl: page.url(),
      succeeded,
      jobCount: jobs.length,
      pagesScraped: result.pagesScraped || 0,
      pagesFetched: result.pagesFetched || 0,
      selectorsUsed: result.selectorsUsed || [],
      errors,
      jobs,
      pageReports: result.pageReports || [],
      settleInfo: result.settleInfo || null,
    };
  } catch (error) {
    console.log(`✗ ${company.name} — 0 jobs — 0 pages`);

    return {
      id: company.id,
      name: company.name,
      careersUrl: company.careersUrl,
      requestedUrl: companyFromReport.careersUrl,
      finalUrl: page.url(),
      succeeded: false,
      jobCount: 0,
      pagesScraped: 0,
      pagesFetched: 0,
      selectorsUsed: [],
      errors: [error?.message || "scrape failed"],
      jobs: [],
      pageReports: [],
      settleInfo: null,
    };
  } finally {
    await page.close();
  }
}

function mergeJobs(existingJobs, scrapedJobs, targetCompanyIds) {
  const byUrl = new Map();

  for (const job of existingJobs) {
    if (job?.source === "js_rendered" && targetCompanyIds.has(job.companyId)) continue;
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

async function main() {
  const careersReport = JSON.parse(await readFile(CAREERS_REPORT_PATH, "utf8"));
  const companies = careersReport.companies
    .filter((company) => company.structureType === "js_rendered" || TARGET_COMPANY_IDS.has(company.id))
    .filter((company) => TARGET_COMPANY_IDS.has(company.id));

  const missing = [...TARGET_COMPANY_IDS].filter((id) => !companies.some((company) => company.id === id));
  if (missing.length > 0) {
    throw new Error(`Missing js_rendered companies in careers report: ${missing.join(", ")}`);
  }

  const browser = await chromium.launch({ headless: true });
  const results = [];

  try {
    for (const company of companies) {
      results.push(await scrapeCompany(browser, company));
    }
  } finally {
    await browser.close();
  }

  const successful = results.filter((result) => result.succeeded);
  const failed = results.filter((result) => !result.succeeded);
  const scrapedJobs = dedupeByUrl(results.flatMap((result) => result.jobs));
  const targetCompanyIds = new Set(companies.map((company) => company.id));
  const existingJobs = await readJsonIfExists(JOBS_PATH, []);
  const allJobs = mergeJobs(Array.isArray(existingJobs) ? existingJobs : [], scrapedJobs, targetCompanyIds);
  const currentCompanies = JSON.parse(await readFile(COMPANIES_PATH, "utf8"));
  const updatedCompanies = updateCompanies(currentCompanies, successful);
  const scrapeReport = {
    generatedAt: FETCHED_AT,
    source: "js_rendered",
    summary: {
      targetCompanies: companies.length,
      companiesSucceeded: successful.length,
      companiesFailed: failed.length,
      totalJobsScraped: scrapedJobs.length,
      totalJobsInFile: allJobs.length,
    },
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
  await appendScrapeReport(scrapeReport);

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
