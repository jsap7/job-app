import { createHash } from "node:crypto";
import { readFile, unlink, writeFile } from "node:fs/promises";
import { chromium } from "playwright";

const COMPANIES_PATH = new URL("../data/companies.json", import.meta.url);
const CAREERS_REPORT_PATH = new URL("../data/careers-report.json", import.meta.url);
const JOBS_PATH = new URL("../data/jobs.json", import.meta.url);
const SCRAPE_REPORT_PATH = new URL("../data/scrape-report.json", import.meta.url);
const PROGRESS_PATH = new URL("../data/scrape-playwright-extended-progress.json", import.meta.url);

const FETCHED_AT = new Date().toISOString();
const MAX_PAGES = 20;
const NAVIGATION_TIMEOUT_MS = 30000;
const NETWORK_IDLE_TIMEOUT_MS = 15000;
const PAGE_SETTLE_MS = 3000;
const SOURCE = "playwright_extended";
const USER_AGENT = "meerko-playwright-extended-scraper/1.0";
const COMPANY_IDS_FILTER = new Set(
  (process.env.COMPANY_IDS || "")
    .split(",")
    .map((id) => id.trim())
    .filter(Boolean),
);
const DRY_RUN = process.env.DRY_RUN === "1" || process.env.DRY_RUN === "true";
const RESUME = process.env.RESUME !== "0" && process.env.FRESH !== "1";
const RETRY_FAILED = process.env.RETRY_FAILED === "1" || process.env.RETRY_FAILED === "true";
const RERUN_DONE = process.env.RERUN_DONE === "1" || process.env.RERUN_DONE === "true";
const CONCURRENCY = Math.max(1, Number.parseInt(process.env.CONCURRENCY || "4", 10) || 4);
const DEBUG_COMPANIES = new Set(
  (process.env.DEBUG_COMPANIES || "")
    .split(",")
    .map((id) => id.trim())
    .filter(Boolean),
);

const EXISTING_JS_RENDERED_IDS = new Set([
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
  openai: {
    careersUrl: "https://openai.com/careers/search/",
  },
  netflix: {
    careersUrl: "https://explore.jobs.netflix.net/careers",
    extractor: scrapeNetflix,
  },
};

const JOB_LIKE_SELECTOR = [
  '[data-testid*="job" i]',
  '[data-testid*="listing" i]',
  '[data-test-id*="position" i]',
  '[data-automation-id*="job" i]',
  '[class*="job-listing" i]',
  '[class*="jobListing"]',
  '[class*="job-item" i]',
  '[class*="job-card" i]',
  '[class*="job-post" i]',
  '[class*="position-card" i]',
  'a[href*="/job"]',
  'a[href*="/jobs/"]',
  'a[href*="/careers/"]',
  'a[href*="/position"]',
  'a[href*="/opening"]',
  'a[href*="/role"]',
  'a[href*="job-boards.greenhouse.io"]',
  'a[href*="boards.greenhouse.io"]',
  'a[href*="jobs.lever.co"]',
  'a[href*="myworkdayjobs.com"]',
  'a[href*="smartrecruiters.com"]',
  'a[href*="ashbyhq.com"]',
].join(", ");

const ROLE_TEXT_PATTERN = /\b(account|administrator|advisor|agent|analyst|architect|associate|backend|business|claims|client|cloud|consultant|counsel|customer|data|designer|developer|director|engineer|executive|finance|frontend|full[- ]stack|growth|intern|lead|legal|machine learning|manager|marketing|operations|people|principal|product|program|project|qa|quality|recruit|research|sales|scientist|security|senior|software|solutions|specialist|staff|strategy|success|support|systems|technical|technician)\b/i;
const GENERIC_TITLE_PATTERN = /^(about|all jobs|all open positions|apply|apply now|back to jobs|benefits|career|careers|create alert|departments?|explore jobs|find your role|job|jobs|learn more|life at\b|locations?|login|open positions|open roles|privacy|read more|search|search jobs|see jobs|see open jobs|see open roles|show less|show more|skip to content|teams?|view all jobs|view all openings|view all roles|view jobs)$/i;
const GENERIC_PATH_PATTERN = /\/(?:about|benefits|blog|candidate-privacy|career|careers|culture|events?|faq|faqs|how-we-hire|internships?|job-simulations|life-at|locations?|login|people|privacy|students?|teams?|work-life)(?:\/)?$/i;
const JOB_BOARD_LINK_TEXT_PATTERN = /\b(all jobs|apply now|browse jobs|careers? portal|current openings|explore jobs|find jobs|job search|open jobs|open positions|open roles|search jobs|see jobs|see open jobs|see open roles|view all jobs|view all openings|view all roles|view jobs)\b/i;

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
  if (ROLE_TEXT_PATTERN.test(text)) return true;
  return text.split(/\s+/).length >= 2 && !/\b(benefits|culture|privacy|talent community)\b/i.test(text);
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
    if (/\/(?:job|jobs|position|positions|opening|openings|role|roles)\//i.test(pathAndQuery)) return true;
    if (/\/careers?\/(?:job|jobs|opening|openings|position|positions|role|roles)\//i.test(pathAndQuery)) return true;
    if (/\/careers?\//i.test(path) && /\b\d{5,}|[a-f0-9-]{16,}\b/i.test(path)) return true;
    if (/\/careers?\//i.test(path) && ROLE_TEXT_PATTERN.test(`${title} ${path.replace(/[-_/]+/g, " ")}`)) return true;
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

async function waitForRenderedJobSignal(page, timeout = NETWORK_IDLE_TIMEOUT_MS) {
  return page.waitForFunction(() => {
    const roleText = /\b(account|administrator|advisor|agent|analyst|architect|associate|backend|business|claims|client|cloud|consultant|counsel|customer|data|designer|developer|director|engineer|executive|finance|frontend|full[- ]stack|growth|intern|lead|legal|machine learning|manager|marketing|operations|people|principal|product|program|project|qa|quality|recruit|research|sales|scientist|security|senior|software|solutions|specialist|staff|strategy|success|support|systems|technical|technician)\b/i;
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
      const isJobPath = /\/(?:job|jobs|position|positions|opening|openings|role|roles)\//i.test(path) || (/\/careers?\//i.test(path) && roleText.test(`${text} ${pathText}`));

      if (genericPath.test(path) || genericTitle.test(text)) continue;
      if ((isKnownBoard || isJobPath) && roleText.test(`${text} ${pathText}`)) matches += 1;
      if (matches >= 3) return true;
    }

    return false;
  }, { timeout });
}

async function settlePage(page, url) {
  await page.goto(url, { waitUntil: "domcontentloaded", timeout: NAVIGATION_TIMEOUT_MS });
  const shouldWaitForJobSignal = (() => {
    try {
      const path = new URL(url).pathname.toLowerCase();
      return /\/(?:job|jobs|openings?|positions?|roles?|careers\/search)(?:\/|$)/i.test(path);
    } catch {
      return false;
    }
  })();

  try {
    await page.waitForLoadState("networkidle", { timeout: NETWORK_IDLE_TIMEOUT_MS });
    if (shouldWaitForJobSignal) {
      await waitForRenderedJobSignal(page, 10000).catch(() => {});
    }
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
    const roleText = /\b(account|administrator|advisor|agent|analyst|architect|associate|backend|business|claims|client|cloud|consultant|counsel|customer|data|designer|developer|director|engineer|executive|finance|frontend|full[- ]stack|growth|intern|lead|legal|machine learning|manager|marketing|operations|people|principal|product|program|project|qa|quality|recruit|research|sales|scientist|security|senior|software|solutions|specialist|staff|strategy|success|support|systems|technical|technician)\b/i;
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
      if (/\/(?:job|jobs|position|positions|opening|openings|role|roles)\//i.test(pathAndQuery)) return true;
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
      return element.closest('[class*="job-listing" i], [class*="job-item" i], [class*="job-card" i], [class*="job-post" i], [class*="position-card" i], li, tr, article, [role="listitem"]') || element;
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
      .map((job) => makeJob(company, { ...job, baseUrl: page.url() }))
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

  return url.toString();
}

async function scrapeGenericWithPagination(page, company, settleInfo) {
  const jobsByUrl = new Map();
  const pageReports = [];
  const selectorsUsed = new Set();
  const errors = [];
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

    const debugTextSample = DEBUG_COMPANIES.has(company.id)
      ? await page.locator("body").innerText({ timeout: 3000 }).catch(() => "")
      : "";

    pageReports.push({
      pageUrl,
      finalUrl: page.url(),
      paginationMethod,
      jobCount: extracted.jobs.length,
      newJobCount,
      selectorsUsed: extracted.selectorsUsed,
      selectorDiagnostics: extracted.selectorDiagnostics,
      ...(debugTextSample ? { textSample: cleanText(debugTextSample).slice(0, 1000) } : {}),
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

  for (let pageIndex = 1; pageIndex < MAX_PAGES; pageIndex += 1) {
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

  for (let pageIndex = pageReports.length; pageIndex < MAX_PAGES; pageIndex += 1) {
    const clicked = await clickPaginationControl(page);
    if (!clicked) break;

    pagesFetched += 1;
    const clickedJobs = await absorbCurrentPage(page.url(), "button");
    if (clickedJobs === 0) break;
  }

  if (jobsByUrl.size < 50) {
    for (let scrollIndex = 0; scrollIndex < 5 && pageReports.length < MAX_PAGES; scrollIndex += 1) {
      const grew = await scrollForMoreJobs(page, company);
      if (!grew) break;

      pagesFetched += 1;
      const scrollJobs = await absorbCurrentPage(page.url(), "infinite_scroll");
      if (scrollJobs === 0) break;
    }
  }

  if (jobsByUrl.size > 0 && jobsByUrl.size < 50 && company.paginationPattern === "none" && pageReports.length === 1) {
    for (const pattern of ["?page=", "?skip=", "?start="]) {
      const pageUrl = nextUrlForPattern(activeCareersUrl, pattern, 1);
      if (!pageUrl) continue;

      try {
        await settlePage(page, pageUrl);
        pagesFetched += 1;
        const patternJobs = await absorbCurrentPage(pageUrl, `url_${pattern}`);
        if (patternJobs > 0) {
          for (let pageIndex = 2; pageIndex < MAX_PAGES; pageIndex += 1) {
            const nextPageUrl = nextUrlForPattern(activeCareersUrl, pattern, pageIndex);
            await settlePage(page, nextPageUrl);
            pagesFetched += 1;
            const pageNewJobs = await absorbCurrentPage(nextPageUrl, `url_${pattern}`);
            if (pageNewJobs === 0) break;
          }
          break;
        }
      } catch {
        // This is an opportunistic fallback; ignore unsupported URL patterns.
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

async function scrapeNetflix(page, company, settleInfo) {
  const jobs = [];
  const pageReports = [];
  const errors = [];
  let total = null;

  for (let pageIndex = 0; pageIndex < MAX_PAGES; pageIndex += 1) {
    const start = pageIndex * 10;
    const apiUrl = `https://explore.jobs.netflix.net/api/apply/v2/jobs?domain=netflix.com&query=&location=&start=${start}`;
    const response = await fetchJsonFromPage(page, apiUrl);

    if (!response.ok) {
      errors.push(`${apiUrl}: HTTP ${response.status}`);
      break;
    }

    total = typeof response.json?.count === "number" ? response.json.count : total;
    const positions = Array.isArray(response.json?.positions) ? response.json.positions : [];
    const pageJobs = positions
      .map((position) => makeJob(company, {
        title: position.name || position.posting_name,
        url: position.canonicalPositionUrl || `https://explore.jobs.netflix.net/careers/job/${position.id}`,
        location: Array.isArray(position.locations) ? position.locations.join(" | ") : position.location,
        department: position.department || position.business_unit,
        postedAt: position.t_create ? new Date(position.t_create * 1000).toISOString() : null,
        remote: /remote/i.test(`${position.location || ""} ${position.locations?.join(" ") || ""} ${position.location_flexibility || ""}`),
      }))
      .filter(Boolean);

    jobs.push(...pageJobs);
    pageReports.push({
      pageUrl: apiUrl,
      finalUrl: page.url(),
      paginationMethod: "netflix_eightfold_start",
      jobCount: pageJobs.length,
      newJobCount: pageJobs.length,
      selectorsUsed: ["Netflix Eightfold jobs API"],
      selectorDiagnostics: [],
    });

    if (positions.length === 0 || positions.length < 10 || jobs.length >= total) break;
  }

  const uniqueJobs = dedupeByUrl(jobs);

  return {
    jobs: uniqueJobs,
    careersUrl: "https://explore.jobs.netflix.net/careers",
    pagesScraped: pageReports.filter((report) => report.newJobCount > 0).length,
    pagesFetched: pageReports.length,
    selectorsUsed: ["https://explore.jobs.netflix.net/api/apply/v2/jobs"],
    pageReports,
    errors: uniqueJobs.length > 0 ? errors : [...errors, "no Netflix API jobs found"],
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
    const errors = succeeded ? result.errors || [] : (result.errors?.length ? result.errors : ["0 jobs found"]);

    console.log(`${succeeded ? "✓" : "✗"} ${company.name} — ${jobs.length} jobs${succeeded ? ` — ${result.pagesScraped || 0} pages` : " found"}`);
    if (DEBUG_COMPANIES.has(company.id)) {
      console.log(JSON.stringify(result.pageReports, null, 2));
    }

    return {
      id: company.id,
      name: company.name,
      careersUrl: result.careersUrl || company.careersUrl,
      requestedUrl: companyFromReport.careersUrl,
      finalUrl: page.url(),
      structureType: company.structureType,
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
    console.log(`✗ ${company.name} — 0 jobs found`);

    return {
      id: company.id,
      name: company.name,
      careersUrl: company.careersUrl,
      requestedUrl: companyFromReport.careersUrl,
      finalUrl: page.url(),
      structureType: company.structureType,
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

function resultForReport(result) {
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

async function writeProgress(results, totalTargets) {
  if (DRY_RUN) return;

  const payload = {
    generatedAt: FETCHED_AT,
    updatedAt: new Date().toISOString(),
    source: SOURCE,
    totalTargets,
    completed: results,
  };

  await writeFile(PROGRESS_PATH, `${JSON.stringify(payload, null, 2)}\n`);
}

async function readProgress(targetCompanyIds) {
  if (!RESUME) return [];

  const progress = await readJsonIfExists(PROGRESS_PATH, null);
  if (!progress || progress.source !== SOURCE || !Array.isArray(progress.completed)) return [];

  return progress.completed.filter((result) => {
    if (!targetCompanyIds.has(result.id)) return false;
    if (RETRY_FAILED && !result.succeeded) return false;
    return Array.isArray(result.jobs);
  });
}

async function clearProgress() {
  if (DRY_RUN) return;

  try {
    await unlink(PROGRESS_PATH);
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
  }
}

async function runConcurrent(companies, browser, completedResults) {
  const resultsById = new Map(completedResults.map((result) => [result.id, result]));
  const pending = companies.filter((company) => !resultsById.has(company.id));
  let nextIndex = 0;
  let progressWrite = Promise.resolve();

  async function checkpoint() {
    const results = companies
      .map((company) => resultsById.get(company.id))
      .filter(Boolean);

    progressWrite = progressWrite.then(() => writeProgress(results, companies.length));
    await progressWrite;
  }

  async function worker() {
    while (nextIndex < pending.length) {
      const company = pending[nextIndex];
      nextIndex += 1;

      console.log(`→ ${company.name}`);
      const result = await scrapeCompany(browser, company);
      resultsById.set(company.id, result);
      await checkpoint();
    }
  }

  const workerCount = Math.min(CONCURRENCY, pending.length);
  await Promise.all(Array.from({ length: workerCount }, () => worker()));
  await progressWrite;

  return companies
    .map((company) => resultsById.get(company.id))
    .filter(Boolean);
}

function targetCompanies(careersReport, scrapeReport) {
  const reportEntries = Array.isArray(scrapeReport) ? scrapeReport : [scrapeReport];
  const successfulExtendedIds = new Set(
    reportEntries
      .filter((entry) => entry?.source === SOURCE)
      .flatMap((entry) => entry?.companies || [])
      .filter((company) => company.succeeded)
      .map((company) => company.id),
  );
  const shouldSkipSuccessfulExtended = !RERUN_DONE && COMPANY_IDS_FILTER.size === 0;
  const failedCustomIds = new Set(
    reportEntries
      .flatMap((entry) => entry?.companies || [])
      .filter((company) => !company.succeeded)
      .map((company) => company.id),
  );
  const companiesById = new Map(careersReport.companies.map((company) => [company.id, company]));
  const failedCustom = [...failedCustomIds]
    .map((id) => companiesById.get(id))
    .filter((company) => {
      if (company?.structureType !== "custom_list") return false;
      return !shouldSkipSuccessfulExtended || !successfulExtendedIds.has(company.id);
    });
  const newJsRendered = careersReport.companies.filter((company) => {
    if (company.structureType !== "js_rendered" || EXISTING_JS_RENDERED_IDS.has(company.id)) return false;
    return !shouldSkipSuccessfulExtended || !successfulExtendedIds.has(company.id);
  });
  const byId = new Map();

  for (const company of [...failedCustom, ...newJsRendered]) {
    if (company?.id) byId.set(company.id, company);
  }

  const companies = [...byId.values()];
  if (COMPANY_IDS_FILTER.size === 0) return companies;

  return companies.filter((company) => COMPANY_IDS_FILTER.has(company.id));
}

async function main() {
  const careersReport = JSON.parse(await readFile(CAREERS_REPORT_PATH, "utf8"));
  const existingScrapeReport = await readJsonIfExists(SCRAPE_REPORT_PATH, []);
  const companies = targetCompanies(careersReport, existingScrapeReport);
  const existingJobs = await readJsonIfExists(JOBS_PATH, []);
  const existingJobUrls = new Set((Array.isArray(existingJobs) ? existingJobs : [])
    .map((job) => normalizeUrl(job.url, job.url))
    .filter(Boolean));
  const targetCompanyIds = new Set(companies.map((company) => company.id));
  const completedResults = await readProgress(targetCompanyIds);

  console.log(`Processing ${companies.length} companies with Playwright`);
  console.log(`Concurrency: ${Math.min(CONCURRENCY, Math.max(companies.length - completedResults.length, 1))}`);
  if (completedResults.length > 0) {
    console.log(`Resuming ${completedResults.length} completed companies from checkpoint`);
  }

  const browser = await chromium.launch({ headless: true });
  let results = [];

  try {
    results = await runConcurrent(companies, browser, completedResults);
  } finally {
    await browser.close();
  }

  const successful = results.filter((result) => result.succeeded);
  const failed = results.filter((result) => !result.succeeded);
  const scrapedJobs = dedupeByUrl(results.flatMap((result) => result.jobs));
  const jobsAdded = scrapedJobs.filter((job) => !existingJobUrls.has(normalizeUrl(job.url, job.url))).length;
  const allJobs = mergeJobs(Array.isArray(existingJobs) ? existingJobs : [], scrapedJobs, targetCompanyIds);
  const currentCompanies = JSON.parse(await readFile(COMPANIES_PATH, "utf8"));
  const updatedCompanies = updateCompanies(currentCompanies, successful);
  const scrapeReport = {
    generatedAt: FETCHED_AT,
    source: SOURCE,
    summary: {
      targetCompanies: companies.length,
      companiesSucceeded: successful.length,
      companiesFailed: failed.length,
      totalJobsScraped: scrapedJobs.length,
      jobsAdded,
      totalJobsInFile: allJobs.length,
    },
    companies: results.map(resultForReport),
  };

  if (!DRY_RUN) {
    await writeFile(JOBS_PATH, `${JSON.stringify(allJobs, null, 2)}\n`);
    await writeFile(COMPANIES_PATH, `${JSON.stringify(updatedCompanies, null, 2)}\n`);
    await appendScrapeReport(scrapeReport);
    await clearProgress();
  }

  console.log("");
  console.log("Summary");
  if (DRY_RUN) console.log("Dry run: no files written");
  console.log(`Jobs added: ${jobsAdded}`);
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
