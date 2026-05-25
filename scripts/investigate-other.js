import { readFile, writeFile } from "node:fs/promises";
import { chromium } from "playwright";

const CAREERS_REPORT_PATH = new URL("../data/careers-report.json", import.meta.url);
const INVESTIGATION_REPORT_PATH = new URL("../data/investigation-report.json", import.meta.url);

const OTHER_COMPANIES = [
  "anthropic",
  "runway",
  "harvey",
  "retool",
  "wells-fargo",
  "walmart",
  "flexport",
  "convoy",
  "riot-games",
  "raytheon",
  "tiktok",
  "yelp",
  "framer",
  "universal",
  "espn",
  "stats-perform",
  "doximity",
  "whoop",
  "genentech",
  "lemonade",
  "waymo",
  "general-motors",
  "toyota-research-institute",
  "khan-academy",
  "arcadia",
  "spacex",
];

const CHROME_USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36";
const NAVIGATION_TIMEOUT_MS = 30_000;
const NETWORK_IDLE_TIMEOUT_MS = 30_000;
const PAGE_SETTLE_MS = 3_000;
const MAX_CAPTURED_REQUESTS = 80;

const JOB_RELATED_REQUEST_PATTERN =
  /(?:\/|%2f)(?:jobs?|careers?|postings?|openings?|positions?|roles?|requisitions?|api)(?:[/?#._-]|$)|[?&](?:jobId|job_id|gh_jid|ashby_jid|lever-origin|req(?:uisition)?(?:Id|id)?)=|greenhouse|ashbyhq|lever\.co|myworkdayjobs|workdayjobs|successfactors|phenompeople|oraclecloud|icims|smartrecruiters|teamtailor/i;

const API_HINT_PATTERN =
  /(?:\/api\/[^"'`\s<>)]*(?:jobs?|careers?|positions?|postings?|openings?|roles?|requisitions?|ashby|greenhouse|lever)|(?:jobs?|careers?|positions?|postings?|openings?|roles?|job[-_]?posts?|job[-_]?metadata)\.json|\/(?:jobs?|careers?|positions?|postings?|openings?|roles?)\/(?:search|api|query)|\/wday\/cxs\/[^"'`\s<>)]*|\/services\/[^"'`\s<>)]*(?:jobs?|postings?|requisitions?))/i;

const NOISY_NETWORK_HOST_PATTERN =
  /(?:google-analytics|googletagmanager|googleadservices|google\.com|doubleclick|segment\.io|mixpanel|amplitude|sentry\.io|datadoghq|browser-intake|linkedin\.com|ads\.linkedin|pinterest|facebook|hotjar|fullstory|intercom|optimizely|intellimize|statsig|launchdarkly|cookiebot|onetrust)/i;

const ATS_DEFINITIONS = [
  {
    id: "greenhouse",
    label: "Greenhouse",
    patterns: [
      ["boards.greenhouse.io", /boards\.greenhouse\.io/i],
      ["job-boards.greenhouse.io", /job-boards\.greenhouse\.io/i],
      ["boards-api.greenhouse.io", /boards-api\.greenhouse\.io/i],
    ],
  },
  {
    id: "ashby",
    label: "Ashby",
    patterns: [["jobs.ashbyhq.com", /jobs\.ashbyhq\.com|api\.ashbyhq\.com/i]],
  },
  {
    id: "lever",
    label: "Lever",
    patterns: [["jobs.lever.co", /jobs\.lever\.co|api\.lever\.co/i]],
  },
  {
    id: "workday",
    label: "Workday",
    patterns: [
      ["myworkdayjobs.com", /myworkdayjobs\.com|workdayjobs\.com/i],
      ["Workday CXS API", /\/wday\/cxs\//i],
    ],
  },
  {
    id: "successfactors",
    label: "SuccessFactors",
    patterns: [
      ["successfactors.com", /successfactors\.com/i],
      ["SAP SuccessFactors career path", /\/career(?:\/|[?#])|career\d+\.successfactors/i],
    ],
  },
  {
    id: "phenom",
    label: "Phenom",
    patterns: [
      ["phenompeople.com", /phenompeople\.com/i],
      ["Phenom API", /\/phenom-ui|\/api\/jobs\/search/i],
    ],
  },
  {
    id: "oracle_hcm",
    label: "Oracle HCM",
    patterns: [
      ["oraclecloud.com", /oraclecloud\.com/i],
      ["Oracle Candidate Experience", /hcmUI\/CandidateExperience|candidate-experience/i],
    ],
  },
  {
    id: "icims",
    label: "iCIMS",
    patterns: [["icims.com", /icims\.com/i]],
  },
  {
    id: "smartrecruiters",
    label: "SmartRecruiters",
    patterns: [["smartrecruiters.com", /smartrecruiters\.com/i]],
  },
  {
    id: "teamtailor",
    label: "Teamtailor",
    patterns: [["teamtailor.com", /teamtailor\.com/i]],
  },
];

const BOT_SIGNAL_DEFINITIONS = [
  ["blocked URL", /\/blocked(?:[/?#]|$)|[?&]g=b(?:&|$)/i, "full"],
  ["Cloudflare challenge", /cf-challenge|cloudflare ray id|checking your browser/i, "full"],
  ["CAPTCHA", /please complete.*captcha|captcha verification|verify.*captcha|i am not a robot|select all images|hcaptcha|cf-turnstile/i, "visible"],
  ["human verification", /verify you are human|are you a human|human verification|complete the security check/i, "visible"],
  ["access denied", /access denied|request blocked|you have been blocked|blocked due to suspicious activity/i, "visible"],
  ["bot protection vendor", /datadome challenge|perimeterx challenge|px-captcha|akamai bot|bot manager|imperva incident|distil networks/i, "full"],
  ["JavaScript/cookie challenge", /enable javascript and cookies|enable cookies to continue/i, "visible"],
];

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function cleanText(value) {
  return String(value || "")
    .replace(/\u00a0/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function humanizeId(id) {
  return String(id || "")
    .split("-")
    .filter(Boolean)
    .map((part) => `${part.slice(0, 1).toUpperCase()}${part.slice(1)}`)
    .join(" ");
}

function readJson(path) {
  return readFile(path, "utf8").then((text) => JSON.parse(text));
}

function normalizeWebsite(website) {
  if (!website) return null;

  let value = String(website).trim();
  if (!value) return null;
  if (!/^https?:\/\//i.test(value)) value = `https://${value}`;

  try {
    const url = new URL(value);
    url.hash = "";
    url.search = "";
    return url.toString().replace(/\/+$/, "");
  } catch {
    return null;
  }
}

function normalizeUrl(value, baseUrl = null) {
  if (!value) return null;

  const cleaned = String(value)
    .trim()
    .replace(/^["'`]+|["'`]+$/g, "")
    .replace(/[),.;\]}]+$/g, "");

  if (!cleaned) return null;

  try {
    const url = new URL(cleaned.startsWith("//") ? `https:${cleaned}` : cleaned, baseUrl || undefined);
    if (!/^https?:$/i.test(url.protocol)) return null;
    url.hash = "";
    return url.toString();
  } catch {
    return null;
  }
}

function sameRootDomain(urlValue, baseValue) {
  try {
    const url = new URL(urlValue);
    const base = new URL(baseValue);
    const root = (host) => {
      const parts = host.replace(/^www\./i, "").toLowerCase().split(".").filter(Boolean);
      return parts.length <= 2 ? parts.join(".") : parts.slice(-2).join(".");
    };
    return root(url.hostname) === root(base.hostname);
  } catch {
    return false;
  }
}

function safeDecode(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function isKnownNoiseHost(hostname) {
  return NOISY_NETWORK_HOST_PATTERN.test(hostname || "");
}

function isKnownAtsHost(hostname) {
  return /greenhouse\.io|ashbyhq\.com|lever\.co|myworkdayjobs\.com|workdayjobs\.com|successfactors\.com|phenompeople\.com|oraclecloud\.com|icims\.com|smartrecruiters\.com|teamtailor\.com/i.test(hostname || "");
}

function isJobPathOrQuery(urlValue) {
  try {
    const url = new URL(urlValue);
    const decodedPath = safeDecode(url.pathname);
    const decodedQuery = safeDecode(url.search);
    return /\/(?:jobs?|careers?|postings?|openings?|positions?|roles?|requisitions?)(?:[/?#._-]|$)/i.test(decodedPath) ||
      /[?&](?:jobId|job_id|gh_jid|ashby_jid|lever-origin|req(?:uisition)?(?:Id|id)?)=/i.test(decodedQuery) ||
      /(?:job[-_]?posts?|job[-_]?metadata|openings?|postings?|positions?)\.json(?:[?#]|$)/i.test(decodedPath);
  } catch {
    return false;
  }
}

function isJobApiUrl(urlValue) {
  try {
    const url = new URL(urlValue);
    const decoded = safeDecode(`${url.pathname}${url.search}`);
    const path = url.pathname;
    return API_HINT_PATTERN.test(decoded) ||
      (/\/api(?:\/|$)/i.test(path) && /\b(jobs?|careers?|positions?|postings?|openings?|roles?|requisitions?|ashby|greenhouse|lever)\b/i.test(decoded)) ||
      /\/(?:search-jobs|jobwidgetsettings|job-board|posting-api)\b/i.test(decoded);
  } catch {
    return false;
  }
}

function isJobDataJsonShape(jsonShape) {
  if (!jsonShape) return false;
  const serialized = JSON.stringify(jsonShape);
  return /\b(jobs?|positions?|postings?|openings?|requisitions?|job[-_]?posts?|greenhouseId)\b/i.test(serialized);
}

function companyUrlCandidates(company) {
  if (company.careersUrl) return [company.careersUrl];

  const website = normalizeWebsite(company.website);
  if (!website) return [];

  return ["/careers", "/jobs"].map((path) => new URL(path, website).toString());
}

function isJobRelatedRequest(request) {
  const resourceType = request.resourceType();
  if (resourceType !== "xhr" && resourceType !== "fetch") return false;

  try {
    const url = new URL(request.url());
    if (isKnownNoiseHost(url.hostname) && !isJobPathOrQuery(url.toString()) && !isJobApiUrl(url.toString())) return false;
    if (isKnownAtsHost(url.hostname)) return true;
    if (isJobApiUrl(url.toString())) return true;
    return isJobPathOrQuery(url.toString());
  } catch {
    return JOB_RELATED_REQUEST_PATTERN.test(request.url());
  }
}

function captureJobRelatedNetwork(page) {
  const entries = [];
  const seen = new Set();
  const byRequest = new Map();
  const responseTasks = new Set();

  page.on("request", (request) => {
    if (!isJobRelatedRequest(request)) return;

    const key = `${request.method()} ${request.url()}`;
    if (seen.has(key) || entries.length >= MAX_CAPTURED_REQUESTS) return;
    seen.add(key);

    const entry = {
      url: request.url(),
      method: request.method(),
      resourceType: request.resourceType(),
      status: null,
      contentType: null,
      jsonShape: null,
      responseError: null,
    };

    entries.push(entry);
    byRequest.set(request, entry);
  });

  page.on("response", (response) => {
    const entry = byRequest.get(response.request());
    if (!entry) return;

    const task = (async () => {
      entry.status = response.status();
      entry.contentType = response.headers()["content-type"] || null;

      if (!looksJsonLike(entry.url, entry.contentType)) return;

      try {
        const text = await response.text();
        if (!looksJsonText(text)) return;
        entry.jsonShape = summarizeJson(JSON.parse(text));
      } catch (error) {
        entry.responseError = error?.message || "could not read JSON response";
      }
    })()
      .catch((error) => {
        entry.responseError = error?.message || "could not inspect response";
      })
      .finally(() => {
        responseTasks.delete(task);
      });

    responseTasks.add(task);
  });

  return {
    entries,
    async waitForResponses() {
      await Promise.allSettled([...responseTasks]);
    },
  };
}

function looksJsonLike(url, contentType) {
  return /\bjson\b/i.test(contentType || "") || /\.json(?:[?#]|$)/i.test(url);
}

function looksJsonText(text) {
  const trimmed = String(text || "").trim();
  return trimmed.startsWith("{") || trimmed.startsWith("[");
}

function summarizeJson(value, depth = 0) {
  if (value === null) return { type: "null" };
  if (Array.isArray(value)) {
    return {
      type: "array",
      length: value.length,
      item: value.length > 0 && depth < 2 ? summarizeJson(value[0], depth + 1) : null,
    };
  }

  if (typeof value === "object") {
    const keys = Object.keys(value);
    const arrays = keys
      .filter((key) => Array.isArray(value[key]))
      .slice(0, 8)
      .map((key) => ({ key, length: value[key].length }));

    return {
      type: "object",
      keys: keys.slice(0, 20),
      arrays,
      sample: depth < 1 ? summarizeObjectSample(value) : null,
    };
  }

  return { type: typeof value };
}

function summarizeObjectSample(value) {
  const sample = {};
  for (const key of Object.keys(value).slice(0, 8)) {
    const item = value[key];
    if (Array.isArray(item)) {
      sample[key] = `array(${item.length})`;
    } else if (item && typeof item === "object") {
      sample[key] = `object(${Object.keys(item).slice(0, 6).join(", ")})`;
    } else {
      sample[key] = typeof item;
    }
  }
  return sample;
}

async function collectDomInfo(page) {
  try {
    return await page.evaluate(() => {
      const clean = (value) => String(value || "").replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim();
      const genericTitle =
        /^(about|all jobs|all open positions|apply|apply now|back to jobs|benefits|career|careers|careers at\b.*|create alert|departments?|explore jobs|find your role|job|job alerts|jobs|learn more|life at\b|locations?|login|open positions|open roles|privacy|read more|search|search jobs|see jobs|see open jobs|see open roles|show less|show more|skip to content|teams?|view all roles|view jobs|view openings)$/i;
      const roleText =
        /\b(account|administrator|advisor|agent|analyst|architect|associate|backend|business|claims|client|cloud|consultant|counsel|customer|data|designer|developer|director|engineer|executive|finance|frontend|full[- ]stack|growth|intern|lead|legal|machine learning|manager|marketing|operations|people|principal|product|program|project|qa|quality|recruit|research|sales|scientist|security|senior|software|solutions|specialist|staff|strategy|success|support|systems|technical|technician|warehouse)\b/i;
      const genericPath =
        /\/(?:about|benefits|blog|candidate-privacy|career|careers|culture|events?|faq|faqs|how-we-hire|internships?|job-simulations|life-at|locations?|login|people|privacy|students?|teams?|work-life)(?:\/)?$/i;

      function absoluteUrl(value) {
        if (!value) return null;
        try {
          const url = new URL(value, location.href);
          if (!/^https?:$/i.test(url.protocol)) return null;
          url.hash = "";
          return url.toString();
        } catch {
          return null;
        }
      }

      function visible(element) {
        const style = window.getComputedStyle(element);
        if (style.display === "none" || style.visibility === "hidden" || Number(style.opacity) === 0) return false;
        const rect = element.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0;
      }

      function likelyJobUrl(value, title = "") {
        const normalized = absoluteUrl(value);
        if (!normalized) return false;

        const url = new URL(normalized);
        const host = url.hostname.toLowerCase();
        const path = url.pathname.toLowerCase().replace(/\/+$/, "");
        const pathAndQuery = `${path}${url.search}`;

        if (genericPath.test(path)) return false;
        if (/[?&](?:gh_jid|jobId|job_id|ashby_jid|lever-origin|req(?:uisition)?(?:Id|id)?)=/i.test(url.search)) return true;
        if (/job-boards\.greenhouse\.io|boards\.greenhouse\.io/i.test(host)) return /\/jobs?\//i.test(path);
        if (/ashbyhq\.com/i.test(host)) return path.split("/").filter(Boolean).length >= 2;
        if (/jobs\.lever\.co/i.test(host)) return path.split("/").filter(Boolean).length >= 2;
        if (/myworkdayjobs\.com|workdayjobs\.com|successfactors\.com|oraclecloud\.com|icims\.com|smartrecruiters\.com/i.test(host)) return /\/(?:job|jobs|position|positions|opening|openings|posting|postings|role|roles)\b/i.test(pathAndQuery);
        if (/teamtailor\.com/i.test(host)) return /\/jobs?\//i.test(path);
        if (/\/(?:job|jobs|position|positions|opening|openings|posting|postings|role|roles)\//i.test(pathAndQuery)) return true;
        if (/\/careers?\//i.test(path) && /\b\d{4,}|[a-f0-9-]{12,}\b/i.test(path)) return true;
        if (/\/careers?\//i.test(path) && roleText.test(`${title} ${path.replace(/[-_/]+/g, " ")}`)) return true;
        return false;
      }

      function likelyTitle(value) {
        const text = clean(value);
        if (!text || text.length < 4 || text.length > 180 || genericTitle.test(text)) return false;
        if (roleText.test(text)) return true;
        return text.split(/\s+/).length >= 2 && !/\b(benefits|culture|privacy|talent community|cookie|newsletter|press)\b/i.test(text);
      }

      function firstText(root, selectors) {
        for (const selector of selectors) {
          const element = root.querySelector(selector);
          const text = clean(element?.innerText || element?.textContent);
          if (likelyTitle(text)) return text;
        }
        return null;
      }

      function titleFor(element, anchor) {
        return (
          firstText(element, [
            '[data-testid*="title" i]',
            '[data-qa*="title" i]',
            '[class*="title" i]',
            '[class*="role" i]',
            "h1",
            "h2",
            "h3",
            "h4",
            "strong",
          ]) ||
          clean(anchor?.innerText || anchor?.textContent) ||
          clean(element.innerText || element.textContent).split(/\s{2,}|\n/)[0]
        );
      }

      function rowFor(element, selector) {
        if (!visible(element)) return null;

        const anchor = element.matches?.("a[href]") ? element : element.querySelector("a[href]");
        const scope = element.matches?.("a[href]")
          ? element.closest('li, article, tr, [role="listitem"], [class*="job" i], [class*="opening" i], [class*="posting" i], [class*="role-card" i], [class*="position-card" i]') || element
          : element;
        const href = absoluteUrl(anchor?.getAttribute("href"));
        const title = titleFor(scope, anchor);
        const text = clean(scope.innerText || scope.textContent);

        if (!text || text.length > 2200) return null;

        const urlLike = href && likelyJobUrl(href, title);
        const titleLike = likelyTitle(title) && roleText.test(title) && /\b(apply|location|remote|hybrid|department|job|role|full-time|part-time|contract)\b/i.test(text);
        if (!urlLike && !titleLike) return null;

        return {
          title: clean(title),
          href,
          text: text.slice(0, 500),
          selector,
        };
      }

      function dedupeRows(rows) {
        const byKey = new Map();
        for (const row of rows) {
          const key = row.href || row.title.toLowerCase();
          if (!key || byKey.has(key)) continue;
          byKey.set(key, row);
        }
        return [...byKey.values()];
      }

      const selectorOrder = [
        {
          selector:
            '[data-testid*="job" i], [data-testid*="listing" i], [data-automation-id*="job" i], [data-qa*="job" i], [data-ph-at-id*="job" i]',
        },
        {
          selector:
            '[class*="job-listing" i], [class*="jobListing"], [class*="job_item" i], [class*="job-item" i], [class*="job-card" i], [class*="job-post" i], [class*="opening" i], [class*="posting" i], [class*="role-card" i], [class*="position-card" i]',
        },
        {
          selector:
            'li:has(a[href]), tr:has(a[href]), article:has(a[href]), [role="listitem"]:has(a[href])',
        },
        {
          selector:
            'a[href*="/job"], a[href*="/jobs/"], a[href*="/career"], a[href*="/position"], a[href*="/opening"], a[href*="/posting"], a[href*="/role"], a[href*="job-boards.greenhouse.io"], a[href*="boards.greenhouse.io"], a[href*="jobs.lever.co"], a[href*="myworkdayjobs.com"], a[href*="smartrecruiters.com"], a[href*="ashbyhq.com"], a[href*="icims.com"], a[href*="successfactors.com"], a[href*="oraclecloud.com"], a[href*="teamtailor.com"]',
        },
      ];

      let best = {
        selector: null,
        count: 0,
        rows: [],
      };

      for (const { selector } of selectorOrder) {
        let elements = [];
        try {
          elements = [...document.querySelectorAll(selector)];
        } catch {
          continue;
        }

        const rows = dedupeRows(elements.map((element) => rowFor(element, selector)).filter(Boolean));
        if (rows.length > best.count) {
          best = { selector, count: rows.length, rows: rows.slice(0, 5) };
        }
      }

      const controls = [...document.querySelectorAll("a[href], button")]
        .filter(visible)
        .map((element) => ({
          tag: element.tagName.toLowerCase(),
          text: clean(element.innerText || element.textContent || element.getAttribute("aria-label")),
          href: absoluteUrl(element.getAttribute("href")),
          ariaLabel: clean(element.getAttribute("aria-label")),
        }));

      const paginationControls = controls.filter((control) => {
        const label = `${control.text} ${control.ariaLabel}`;
        if (/\b(next|load more|show more|view more|more jobs|older|page \d+)\b/i.test(label)) return true;
        if (control.href && /[?&](?:page|offset|start)=\d+|\/page\/\d+/i.test(control.href)) return true;
        return false;
      });

      const searchSelectors = [
        'input[type="search"]',
        'input[placeholder*="search" i]',
        'input[placeholder*="keyword" i]',
        'input[placeholder*="location" i]',
        'input[name*="search" i]',
        'input[name*="keyword" i]',
        'select',
        'button[aria-label*="filter" i]',
        '[class*="filter" i]',
        '[data-testid*="filter" i]',
      ];
      const searchFilterSelectors = [];
      for (const selector of searchSelectors) {
        try {
          if ([...document.querySelectorAll(selector)].some(visible)) searchFilterSelectors.push(selector);
        } catch {
          // Ignore invalid selectors in older browser engines.
        }
      }

      const scripts = [...document.scripts].map((script) => ({
        src: script.src || null,
        inline: script.src ? null : clean(script.textContent).slice(0, 6000),
      }));
      const iframes = [...document.querySelectorAll("iframe[src]")].map((iframe) => absoluteUrl(iframe.getAttribute("src"))).filter(Boolean);
      const links = [...document.querySelectorAll("a[href]")]
        .map((anchor) => ({
          href: absoluteUrl(anchor.getAttribute("href")),
          text: clean(anchor.innerText || anchor.textContent).slice(0, 160),
        }))
        .filter((link) => link.href);

      return {
        title: document.title || null,
        visibleText: clean(document.body?.innerText || document.documentElement?.innerText || "").slice(0, 50_000),
        scriptSources: scripts.map((script) => script.src).filter(Boolean),
        inlineScriptSnippets: scripts.filter((script) => script.inline).map((script) => script.inline).slice(0, 25),
        iframeSources: iframes,
        links: links.slice(0, 400),
        jobSignal: best,
        pagination: {
          detected: paginationControls.length > 0,
          controls: paginationControls.slice(0, 8),
        },
        searchFilter: {
          detected: searchFilterSelectors.length > 0,
          selectors: searchFilterSelectors,
        },
      };
    });
  } catch (error) {
    return {
      title: null,
      visibleText: "",
      scriptSources: [],
      inlineScriptSnippets: [],
      iframeSources: [],
      links: [],
      jobSignal: { selector: null, count: 0, rows: [] },
      pagination: { detected: false, controls: [] },
      searchFilter: { detected: false, selectors: [] },
      error: error?.message || "could not inspect rendered DOM",
    };
  }
}

function extractUrlsFromText(text, baseUrl = null) {
  const value = String(text || "");
  const urls = [];
  const seen = new Set();

  const push = (candidate) => {
    const normalized = normalizeUrl(candidate, baseUrl);
    if (!normalized || seen.has(normalized)) return;
    seen.add(normalized);
    urls.push(normalized);
  };

  for (const match of value.matchAll(/(?:https?:)?\/\/[^\s"'<>\\)]+/gi)) {
    push(match[0]);
  }

  for (const match of value.matchAll(/\b(?:href|src)=["']([^"']+)["']/gi)) {
    push(match[1]);
  }

  for (const match of value.matchAll(/["'`]((?:\/|\.\.?\/)[^"'`<>\\]*(?:jobs?|careers?|postings?|openings?|positions?|roles?|api|wday\/cxs)[^"'`<>\\]*)["'`]/gi)) {
    push(match[1]);
  }

  return urls;
}

function extractApiHints(text, baseUrl) {
  return extractUrlsFromText(text, baseUrl)
    .filter((url) => isJobApiUrl(url))
    .slice(0, 40);
}

function unique(values) {
  return [...new Set(values.filter(Boolean))];
}

function detectBotSignals({ finalUrl, sourceHtml, renderedHtml, domInfo }) {
  const visibleCombined = [
    finalUrl,
    domInfo?.title,
    domInfo?.visibleText,
  ]
    .filter(Boolean)
    .join("\n");
  const fullCombined = [
    visibleCombined,
    sourceHtml,
    renderedHtml,
  ]
    .filter(Boolean)
    .join("\n");

  const signals = [];
  for (const [label, pattern, scope] of BOT_SIGNAL_DEFINITIONS) {
    const target = scope === "visible" ? visibleCombined : fullCombined;
    if (pattern.test(target)) signals.push(label);
  }
  return unique(signals);
}

function evidenceSections({ finalUrl, sourceHtml, renderedHtml, domInfo, networkRequests }) {
  return [
    { label: "final URL", text: finalUrl || "" },
    { label: "page source", text: sourceHtml || "" },
    { label: "rendered page", text: renderedHtml || "" },
    { label: "rendered DOM text", text: domInfo?.visibleText || "" },
    { label: "script tags", text: [...(domInfo?.scriptSources || []), ...(domInfo?.inlineScriptSnippets || [])].join("\n") },
    { label: "iframes", text: (domInfo?.iframeSources || []).join("\n") },
    { label: "network requests", text: (networkRequests || []).map((request) => request.url).join("\n") },
  ];
}

function detectAts(visit) {
  const sections = evidenceSections(visit);

  for (const definition of ATS_DEFINITIONS) {
    const signals = [];
    for (const section of sections) {
      for (const [patternLabel, pattern] of definition.patterns) {
        if (pattern.test(section.text)) {
          signals.push(`${patternLabel} found in ${section.label}`);
        }
      }
    }

    if (signals.length > 0) {
      return {
        atsDetected: definition.id,
        atsSignals: unique(signals),
      };
    }
  }

  const customApiHints = customApiCandidates(visit);
  if (customApiHints.length > 0) {
    return {
      atsDetected: "custom_api",
      atsSignals: customApiHints.slice(0, 5).map((url) => `first-party job API hint found: ${url}`),
    };
  }

  if ((visit.domInfo?.jobSignal?.count || 0) > 0) {
    return {
      atsDetected: "custom_rendered",
      atsSignals: [`${visit.domInfo.jobSignal.count} likely jobs found in rendered DOM`],
    };
  }

  return {
    atsDetected: "unknown",
    atsSignals: [],
  };
}

function customApiCandidates(visit) {
  const baseUrl = visit.finalUrl || visit.requestedUrl;
  const sourceHints = unique([
    ...extractApiHints(visit.sourceHtml || "", baseUrl),
    ...extractApiHints(visit.renderedHtml || "", baseUrl),
    ...(visit.domInfo?.scriptSources || []).filter((url) => isJobApiUrl(url)),
    ...(visit.domInfo?.inlineScriptSnippets || []).flatMap((snippet) => extractApiHints(snippet, baseUrl)),
  ]);

  const networkHints = (visit.networkRequests || [])
    .filter((request) => {
      if (isJobDataJsonShape(request.jsonShape)) return true;
      if (!sameRootDomain(request.url, baseUrl) && !isKnownAtsHost(new URL(request.url).hostname)) return false;
      return isJobApiUrl(request.url);
    })
    .map((request) => request.url);

  return unique([...sourceHints.filter((url) => sameRootDomain(url, baseUrl)), ...networkHints]);
}

function allSourceUrls(visit) {
  const baseUrl = visit.finalUrl || visit.requestedUrl;
  return unique([
    baseUrl,
    ...extractUrlsFromText(visit.sourceHtml || "", baseUrl),
    ...extractUrlsFromText(visit.renderedHtml || "", baseUrl),
    ...(visit.domInfo?.scriptSources || []),
    ...(visit.domInfo?.iframeSources || []),
    ...(visit.domInfo?.links || []).map((link) => link.href),
    ...(visit.networkRequests || []).map((request) => request.url),
  ]);
}

function pathSegments(url) {
  return url.pathname
    .split("/")
    .map((segment) => segment.trim())
    .filter(Boolean);
}

function extractAtsMetadata(atsDetected, visit) {
  const urls = allSourceUrls(visit);

  for (const value of urls) {
    let url;
    try {
      url = new URL(value);
    } catch {
      continue;
    }

    const host = url.hostname.toLowerCase();
    const segments = pathSegments(url);

    if (atsDetected === "greenhouse") {
      if (host === "boards.greenhouse.io" || host === "job-boards.greenhouse.io") {
        const slug = url.searchParams.get("for") || segments.find((segment) => segment !== "embed" && segment !== "jobs");
        if (slug) return { slug };
      }
      if (host === "boards-api.greenhouse.io") {
        const index = segments.findIndex((segment) => segment === "boards");
        if (index >= 0 && segments[index + 1]) return { slug: segments[index + 1] };
      }
    }

    if (atsDetected === "ashby" && /ashbyhq\.com$/i.test(host)) {
      const slug = url.searchParams.get("organizationHostedJobsPageName") || segments[0];
      if (slug) return { slug };
    }

    if (atsDetected === "lever" && /lever\.co$/i.test(host)) {
      if (segments[0]) return { slug: segments[0] };
    }

    if (atsDetected === "workday" && /(myworkdayjobs|workdayjobs|myworkday)\.com$/i.test(host)) {
      const cxsIndex = segments.findIndex((segment) => segment === "cxs");
      if (cxsIndex >= 0 && segments[cxsIndex + 1] && segments[cxsIndex + 2]) {
        return {
          tenant: segments[cxsIndex + 1],
          site: segments[cxsIndex + 2],
          server: host.match(/\b(wd\d+)\b/i)?.[1] || null,
        };
      }

      const tenantMatch = host.match(/^([^.]+)\.(wd\d+)\.myworkdayjobs\.com$/i);
      const site = segments.find((segment) => !/^(en-US|en|search|job|jobs)$/i.test(segment));
      return {
        tenant: tenantMatch?.[1] || null,
        site: site || null,
        server: tenantMatch?.[2] || host.match(/\b(wd\d+)\b/i)?.[1] || null,
      };
    }

    if (atsDetected === "successfactors" && /successfactors\.com$/i.test(host)) {
      return {
        tenant: url.searchParams.get("company") || url.searchParams.get("companyId") || host.split(".")[0] || null,
      };
    }

    if (atsDetected === "oracle_hcm" && /oraclecloud\.com$/i.test(host)) {
      const siteIndex = segments.findIndex((segment) => /^sites$/i.test(segment));
      return {
        host,
        site: siteIndex >= 0 ? segments[siteIndex + 1] || null : null,
      };
    }

    if (atsDetected === "icims" && /icims\.com$/i.test(host)) {
      return { tenant: host.split(".")[0] || null };
    }

    if (atsDetected === "smartrecruiters" && /smartrecruiters\.com$/i.test(host)) {
      return { slug: segments[0] || null };
    }

    if (atsDetected === "teamtailor" && /teamtailor\.com$/i.test(host)) {
      return { slug: host.replace(/\.teamtailor\.com$/i, "") || null };
    }
  }

  return {};
}

function assessScrapeability({ loadedSuccessfully, botDetected, httpStatus, atsDetected, networkRequests, domInfo }) {
  if (botDetected || httpStatus === 403 || httpStatus === 429) return "blocked";
  if (!loadedSuccessfully) return "hard";

  const hasJsonJobResponse = networkRequests.some((request) => isJobDataJsonShape(request.jsonShape));
  if (hasJsonJobResponse) return "easy";

  if (["greenhouse", "ashby", "lever", "smartrecruiters", "teamtailor", "custom_api"].includes(atsDetected)) return "easy";
  if (["workday", "successfactors", "oracle_hcm", "icims", "phenom"].includes(atsDetected)) return "medium";
  if ((domInfo?.jobSignal?.count || 0) > 0) return "medium";

  return "hard";
}

function recommendationFor(result, metadata, customApiHints) {
  if (result.scrapeability === "blocked") {
    const reason = result.botSignals?.[0] || "bot detection";
    return `Blocked by ${reason}, needs proxy or alternate ATS/API endpoint discovery`;
  }

  switch (result.atsDetected) {
    case "greenhouse":
      return metadata.slug ? `Use Greenhouse API with slug ${metadata.slug}` : "Use Greenhouse API after extracting board slug from detected Greenhouse URL";
    case "ashby":
      return metadata.slug ? `Use Ashby API with slug ${metadata.slug}` : "Use Ashby jobs API after extracting organization slug";
    case "lever":
      return metadata.slug ? `Use Lever postings API with slug ${metadata.slug}` : "Use Lever postings API after extracting company slug";
    case "workday":
      return `Workday - tenant ${metadata.tenant || "unknown"}, site ${metadata.site || "unknown"}${metadata.server ? `, wd server ${metadata.server}` : ""}`;
    case "successfactors":
      return `SuccessFactors - tenant ${metadata.tenant || "unknown"}, inspect career/CXS API requests`;
    case "phenom":
      return "Phenom - use captured JSON/search API if available, otherwise scrape rendered search results with Playwright";
    case "oracle_hcm":
      return `Oracle HCM - host ${metadata.host || "unknown"}${metadata.site ? `, site ${metadata.site}` : ""}, use Candidate Experience API`;
    case "icims":
      return `iCIMS - tenant ${metadata.tenant || "unknown"}, use iCIMS jobs/search endpoint`;
    case "smartrecruiters":
      return metadata.slug ? `Use SmartRecruiters API with company slug ${metadata.slug}` : "Use SmartRecruiters API after extracting company slug";
    case "teamtailor":
      return metadata.slug ? `Use Teamtailor careers API/site for ${metadata.slug}` : "Use Teamtailor careers API/site";
    case "custom_api":
      return customApiHints[0] ? `Use captured first-party API ${customApiHints[0]}` : "Use captured first-party careers/jobs API";
    case "custom_rendered":
      return `Scrape rendered DOM, jobs in ${result.jobCardSelector || "detected job card elements"}${result.paginationDetected ? ", handle pagination/load-more controls" : ""}`;
    default:
      return "Manual follow-up; page loaded but no ATS, API, or reliable job-card signal was found";
  }
}

function noteFor(result, visit, customApiHints) {
  const notes = [];
  if (visit.navigationError) notes.push(`navigation error: ${visit.navigationError}`);
  if (visit.networkIdleError) notes.push(`networkidle wait failed: ${visit.networkIdleError}`);
  if (visit.sourceError) notes.push(`main document source unavailable: ${visit.sourceError}`);
  if (visit.domInfo?.error) notes.push(`DOM inspection error: ${visit.domInfo.error}`);
  if (customApiHints.length > 0) notes.push(`${customApiHints.length} first-party API hint(s) found`);
  if (result.jobsVisibleInDOM) notes.push("jobs visible in rendered DOM");
  if (result.atsSignals.length > 0) notes.push("ATS signals found in rendered/source/network data");
  return notes.join("; ") || null;
}

async function visitUrl(context, company, requestedUrl) {
  const page = await context.newPage();
  page.setDefaultNavigationTimeout(NAVIGATION_TIMEOUT_MS);
  page.setDefaultTimeout(15_000);

  const network = captureJobRelatedNetwork(page);
  let mainResponse = null;
  let navigationError = null;
  let networkIdle = false;
  let networkIdleError = null;
  let sourceHtml = "";
  let sourceError = null;

  try {
    try {
      mainResponse = await page.goto(requestedUrl, {
        waitUntil: "domcontentloaded",
        timeout: NAVIGATION_TIMEOUT_MS,
      });
    } catch (error) {
      navigationError = error?.message || "navigation failed";
    }

    if (!navigationError) {
      try {
        await page.waitForLoadState("networkidle", { timeout: NETWORK_IDLE_TIMEOUT_MS });
        networkIdle = true;
      } catch (error) {
        networkIdleError = error?.message || "networkidle wait failed";
      }
    }

    await sleep(PAGE_SETTLE_MS);
    await network.waitForResponses();

    if (mainResponse) {
      try {
        sourceHtml = await mainResponse.text();
      } catch (error) {
        sourceError = error?.message || "could not read main document source";
      }
    }

    const renderedHtml = await page.content().catch(() => "");
    const domInfo = await collectDomInfo(page);

    return {
      company,
      requestedUrl,
      finalUrl: page.url(),
      httpStatus: mainResponse?.status() ?? null,
      navigationError,
      networkIdle,
      networkIdleError,
      sourceHtml,
      sourceError,
      renderedHtml,
      domInfo,
      networkRequests: network.entries,
    };
  } finally {
    await page.close().catch(() => {});
  }
}

function analyzeVisit(visit) {
  const botSignals = detectBotSignals(visit);
  const botDetected = botSignals.length > 0;
  const loadedSuccessfully = Boolean(
    visit.httpStatus &&
      visit.httpStatus >= 200 &&
      visit.httpStatus < 400 &&
      !visit.navigationError &&
      !botDetected,
  );
  const ats = detectAts(visit);
  const customApiHints = customApiCandidates(visit);
  const metadata = extractAtsMetadata(ats.atsDetected, visit);
  const jobSignal = visit.domInfo?.jobSignal || { selector: null, count: 0, rows: [] };
  const example = jobSignal.rows?.find((row) => row.href) || jobSignal.rows?.[0] || null;
  const scrapeability = assessScrapeability({
    loadedSuccessfully,
    botDetected,
    httpStatus: visit.httpStatus,
    atsDetected: ats.atsDetected,
    networkRequests: visit.networkRequests,
    domInfo: visit.domInfo,
  });

  const result = {
    id: visit.company.id,
    name: visit.company.name || humanizeId(visit.company.id),
    website: visit.company.website || null,
    requestedUrl: visit.requestedUrl,
    careersUrl: visit.requestedUrl,
    finalUrl: visit.finalUrl,
    httpStatus: visit.httpStatus,
    loadedSuccessfully,
    botDetected,
    botSignals,
    atsDetected: ats.atsDetected,
    atsSignals: ats.atsSignals,
    atsMetadata: metadata,
    jobCount: jobSignal.count || 0,
    jobsVisibleInDOM: (jobSignal.count || 0) > 0,
    jobCardSelector: jobSignal.selector,
    jobCardExample: example
      ? {
          title: example.title || null,
          text: example.text || null,
          url: example.href || null,
        }
      : null,
    exampleJobUrl: example?.href || null,
    paginationDetected: Boolean(visit.domInfo?.pagination?.detected),
    paginationSignals: visit.domInfo?.pagination?.controls || [],
    searchFilterDetected: Boolean(visit.domInfo?.searchFilter?.detected),
    searchFilterSelectors: visit.domInfo?.searchFilter?.selectors || [],
    scriptApiHints: unique([
      ...(visit.domInfo?.scriptSources || []).filter((url) => isJobApiUrl(url)),
      ...(visit.domInfo?.inlineScriptSnippets || []).flatMap((snippet) => extractApiHints(snippet, visit.finalUrl || visit.requestedUrl)),
    ]).slice(0, 30),
    networkRequests: visit.networkRequests,
    scrapeability,
    recommendedApproach: null,
    notes: null,
  };

  result.recommendedApproach = recommendationFor(result, metadata, customApiHints);
  result.notes = noteFor(result, visit, customApiHints);
  return result;
}

function missingUrlResult(company) {
  return {
    id: company.id,
    name: company.name || humanizeId(company.id),
    website: company.website || null,
    requestedUrl: null,
    careersUrl: null,
    finalUrl: null,
    httpStatus: null,
    loadedSuccessfully: false,
    botDetected: false,
    botSignals: [],
    atsDetected: "unknown",
    atsSignals: [],
    atsMetadata: {},
    jobCount: 0,
    jobsVisibleInDOM: false,
    jobCardSelector: null,
    jobCardExample: null,
    exampleJobUrl: null,
    paginationDetected: false,
    paginationSignals: [],
    searchFilterDetected: false,
    searchFilterSelectors: [],
    scriptApiHints: [],
    networkRequests: [],
    scrapeability: "hard",
    recommendedApproach: "No careersUrl and no website fallback URL available; research manually",
    notes: "No URL candidates available",
    triedUrls: [],
  };
}

async function investigateCompany(context, company) {
  const candidates = companyUrlCandidates(company);
  if (candidates.length === 0) return missingUrlResult(company);

  const triedUrls = [];
  let lastResult = null;

  for (const requestedUrl of candidates) {
    const visit = await visitUrl(context, company, requestedUrl);
    const result = analyzeVisit(visit);
    triedUrls.push({
      requestedUrl,
      finalUrl: result.finalUrl,
      httpStatus: result.httpStatus,
      loadedSuccessfully: result.loadedSuccessfully,
      botDetected: result.botDetected,
      navigationError: visit.navigationError,
      networkIdle: visit.networkIdle,
      networkIdleError: visit.networkIdleError,
    });
    lastResult = result;

    if (result.loadedSuccessfully) break;
  }

  return {
    ...lastResult,
    triedUrls,
  };
}

function buildSummary(companies) {
  const summary = {
    total: companies.length,
    easy: 0,
    medium: 0,
    hard: 0,
    blocked: 0,
    byAts: {},
  };

  for (const company of companies) {
    summary[company.scrapeability] += 1;
    summary.byAts[company.atsDetected] = (summary.byAts[company.atsDetected] || 0) + 1;
  }

  return summary;
}

async function targetCompanies() {
  const careersReport = await readJson(CAREERS_REPORT_PATH);
  const companies = Array.isArray(careersReport.companies) ? careersReport.companies : [];
  const byId = new Map(companies.map((company) => [company.id, company]));

  return OTHER_COMPANIES.map((id) => {
    const company = byId.get(id);
    return {
      id,
      name: company?.name || humanizeId(id),
      website: company?.website || null,
      careersUrl: company?.careersUrl || null,
    };
  });
}

async function main() {
  const companies = await targetCompanies();
  const browser = await chromium.launch({
    headless: true,
    args: ["--disable-http2"],
  });
  const context = await browser.newContext({
    userAgent: CHROME_USER_AGENT,
    viewport: { width: 1440, height: 1200 },
    extraHTTPHeaders: {
      Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,application/json;q=0.8,*/*;q=0.7",
      "Accept-Language": "en-US,en;q=0.9",
    },
  });
  const results = [];

  try {
    for (const company of companies) {
      const result = await investigateCompany(context, company);
      results.push(result);

      const mark = result.scrapeability === "blocked" || !result.loadedSuccessfully ? "✗" : "✓";
      const detection = result.atsDetected && result.atsDetected !== "unknown" ? `${result.atsDetected} detected` : "no ATS detected";
      console.log(`${mark} ${result.name} - ${result.scrapeability} - ${detection}`);
    }
  } finally {
    await context.close().catch(() => {});
    await browser.close().catch(() => {});
  }

  const report = {
    generatedAt: new Date().toISOString(),
    summary: buildSummary(results),
    companies: results,
  };

  await writeFile(INVESTIGATION_REPORT_PATH, `${JSON.stringify(report, null, 2)}\n`);
  console.log(`Wrote ${new URL(INVESTIGATION_REPORT_PATH).pathname}`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
