import { readFile, writeFile } from "node:fs/promises";
import * as cheerio from "cheerio";

const COMPANIES_PATH = new URL("../data/companies.json", import.meta.url);
const REPORT_PATH = new URL("../data/careers-report.json", import.meta.url);

const CAREERS_PATHS = ["/careers", "/jobs", "/work-with-us", "/join", "/about/careers", "/company/careers"];
const BATCH_SIZE = 3;
const BATCH_DELAY_MS = 1000;
const REQUEST_TIMEOUT_MS = 8000;
const RETRY_DELAY_MS = 2000;
const USER_AGENT = "meerko-careers-crawler/1.0";

const STRUCTURE_TYPES = [
  "greenhouse_embed",
  "ashby_embed",
  "lever_embed",
  "workday",
  "icims",
  "smartrecruiters",
  "bamboohr",
  "redirect_to_ats",
  "custom_table",
  "custom_list",
  "custom_api",
  "js_rendered",
  "not_found",
  "blocked",
  "other",
];

const SCRAPEABLE_TYPES = new Set([
  "greenhouse_embed",
  "ashby_embed",
  "lever_embed",
  "custom_table",
  "custom_list",
  "custom_api",
  "redirect_to_ats",
]);

const API_HINT_PATTERNS = [
  /\/api\/[^?#"'`]*(jobs?|careers?|positions?|postings?|openings?|vacancies?|requisitions?)/i,
  /jobs?\.json/i,
  /careers?\.json/i,
  /positions?\.json/i,
  /job-postings?/i,
  /postings?\/?(?:search)?/i,
  /openings?/i,
  /vacancies?/i,
  /requisitions?/i,
  /\/jobs\/search/i,
  /\/careers\/search/i,
];

const JOB_TEXT_PATTERN = /\b(job|jobs|career|careers|position|positions|opening|openings|posting|postings|role|roles|apply)\b/i;
const JOB_LINK_PATTERN = /\/(?:jobs?|careers?|positions?|openings?|postings?|roles?)\b|jobId=|job_id=|gh_jid=|lever-origin/i;
const GENERIC_JOB_LINK_TEXT = /^(apply|apply now|view job|view role|view opening|learn more|job|jobs|career|careers|see jobs|view jobs|open roles|all jobs|search jobs|browse jobs|explore jobs|open positions|view open positions|all open positions|current openings|view all openings|see open positions|explore roles)$/i;

const ATS_HOST_PATTERNS = [
  ["greenhouse", /(^|\.)boards\.greenhouse\.io$|(^|\.)job-boards\.greenhouse\.io$|(^|\.)boards-api\.greenhouse\.io$/],
  ["ashby", /(^|\.)ashbyhq\.com$/],
  ["lever", /(^|\.)lever\.co$/],
  ["workday", /(^|\.)myworkdayjobs\.com$|(^|\.)workdayjobs\.com$/],
  ["icims", /(^|\.)icims\.com$/],
  ["smartrecruiters", /(^|\.)smartrecruiters\.com$/],
  ["bamboohr", /(^|\.)bamboohr\.com$/],
];

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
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

function careersCandidates(website) {
  const base = normalizeWebsite(website);
  if (!base) return [];
  return CAREERS_PATHS.map((path) => `${base}${path}`);
}

function basicDecode(value) {
  return String(value || "")
    .replace(/&amp;/gi, "&")
    .replace(/&#x2F;/gi, "/")
    .replace(/&#47;/g, "/")
    .replace(/\\u002F/gi, "/")
    .replace(/\\\//g, "/");
}

function cleanCandidate(value) {
  return basicDecode(value)
    .trim()
    .replace(/^["'`]+|["'`]+$/g, "")
    .replace(/[),.;\]}]+$/g, "");
}

function toUrl(value, baseUrl = null) {
  const cleaned = cleanCandidate(value);
  if (!cleaned) return null;

  const withProtocol = cleaned.startsWith("//") ? `https:${cleaned}` : cleaned;

  try {
    if (/^https?:\/\//i.test(withProtocol)) return new URL(withProtocol);
    if (baseUrl) return new URL(withProtocol, baseUrl);
  } catch {
    return null;
  }

  return null;
}

function rootDomain(hostname) {
  const parts = String(hostname || "").replace(/^www\./i, "").split(".").filter(Boolean);
  if (parts.length <= 2) return parts.join(".");
  return parts.slice(-2).join(".");
}

function sameSite(hostname, baseHostname) {
  if (!hostname || !baseHostname) return false;
  const host = hostname.replace(/^www\./i, "").toLowerCase();
  const base = baseHostname.replace(/^www\./i, "").toLowerCase();
  return host === base || host.endsWith(`.${base}`) || rootDomain(host) === rootDomain(base);
}

function isLikelyAsset(url) {
  return /\.(?:js|css|png|jpe?g|gif|svg|webp|ico|woff2?|ttf|eot|mp4|webm|pdf)(?:[?#]|$)/i.test(url.pathname);
}

function isBlockedStatus(status) {
  return status === 403 || status === 429;
}

function detectBlockedContent(html) {
  const text = stripToVisibleText(html).toLowerCase();
  if (text.includes("access denied")) return "access denied";
  if (text.includes("request blocked")) return "request blocked";
  if (text.includes("too many requests")) return "too many requests";
  if (text.includes("verify you are human")) return "human verification";
  if (text.includes("enable javascript and cookies")) return "bot challenge";
  if (text.includes("cf-challenge") || text.includes("cloudflare ray id")) return "cloudflare challenge";
  if (text.includes("captcha")) return "captcha";
  return null;
}

function stripToVisibleText(html) {
  return basicDecode(html)
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript\b[^>]*>[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<svg\b[^>]*>[\s\S]*?<\/svg>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

async function fetchPage(url) {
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
        redirected: response.redirected || response.url !== url,
        body,
        attempts: attempt + 1,
      };
    } catch (error) {
      clearTimeout(timeout);
      return {
        ok: false,
        status: null,
        finalUrl: url,
        redirected: false,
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
    redirected: false,
    body: "",
    attempts: 2,
    error: "fetch failed",
  };
}

async function findCareersPage(company) {
  const candidates = careersCandidates(company.website);
  const tried = [];
  let blockedResult = null;
  let lastResult = null;

  for (const url of candidates) {
    const result = await fetchPage(url);
    const triedResult = {
      requestedUrl: url,
      finalUrl: result.finalUrl,
      httpStatus: result.status,
      redirected: result.redirected,
      attempts: result.attempts,
      error: result.error || null,
    };
    tried.push(triedResult);
    lastResult = result;

    if (isBlockedStatus(result.status) && !blockedResult) {
      blockedResult = { ...result, requestedUrl: url };
    }

    if (result.ok) {
      return {
        found: true,
        blocked: false,
        requestedUrl: url,
        careersUrl: result.finalUrl,
        httpStatus: result.status,
        redirected: result.redirected,
        html: result.body,
        tried,
      };
    }
  }

  if (blockedResult) {
    return {
      found: false,
      blocked: true,
      requestedUrl: blockedResult.requestedUrl,
      careersUrl: blockedResult.finalUrl,
      httpStatus: blockedResult.status,
      redirected: blockedResult.redirected,
      html: "",
      tried,
    };
  }

  return {
    found: false,
    blocked: false,
    requestedUrl: lastResult?.finalUrl || candidates[0] || null,
    careersUrl: lastResult?.finalUrl || null,
    httpStatus: lastResult?.status || null,
    redirected: lastResult?.redirected || false,
    html: "",
    tried,
  };
}

function extractUrlCandidates($, html, baseUrl) {
  const values = [];
  const seen = new Set();
  const push = (value) => {
    const cleaned = cleanCandidate(value);
    if (!cleaned || seen.has(cleaned)) return;
    seen.add(cleaned);
    values.push(cleaned);
  };

  $("[href],[src],[action],[data-url],[data-href]").each((_, element) => {
    for (const attr of ["href", "src", "action", "data-url", "data-href"]) {
      const value = $(element).attr(attr);
      if (value) push(value);
    }
  });

  const normalizedHtml = basicDecode(html);
  const absolutePattern = /(?:https?:)?\/\/[^\s"'<>\\]+/gi;
  for (const match of normalizedHtml.matchAll(absolutePattern)) {
    push(match[0]);
  }

  const quotedRelativePattern = /["'`]((?:\/|\.\.?\/)[^"'`<>]*?(?:api|jobs?|careers?|positions?|postings?|openings?|vacancies)[^"'`<>]*)["'`]/gi;
  for (const match of normalizedHtml.matchAll(quotedRelativePattern)) {
    push(match[1]);
  }

  return values
    .map((value) => toUrl(value, baseUrl))
    .filter(Boolean);
}

function atsKindForUrl(value) {
  const url = value instanceof URL ? value : toUrl(value);
  if (!url) return null;
  const host = url.hostname.toLowerCase();

  for (const [kind, pattern] of ATS_HOST_PATTERNS) {
    if (pattern.test(host)) return kind;
  }

  return null;
}

function extractAtsLinks(urls, finalUrl) {
  const all = [];
  const seen = new Set();

  const push = (url) => {
    const kind = atsKindForUrl(url);
    if (!kind) return;
    const href = url.toString();
    if (seen.has(href)) return;
    seen.add(href);
    all.push({ type: kind, url: href });
  };

  const final = toUrl(finalUrl);
  if (final) push(final);
  for (const url of urls) push(url);

  return all;
}

function contentReferences(html, finalUrl) {
  const lower = `${finalUrl || ""}\n${basicDecode(html)}`.toLowerCase();
  return {
    greenhouse: lower.includes("boards.greenhouse.io") || lower.includes("job-boards.greenhouse.io"),
    ashby: lower.includes("ashbyhq.com"),
    lever: lower.includes("jobs.lever.co") || lower.includes("api.lever.co"),
    workday: lower.includes("myworkdayjobs.com") || lower.includes("workday"),
    icims: lower.includes("icims.com"),
    smartrecruiters: lower.includes("smartrecruiters.com"),
    bamboohr: lower.includes("bamboohr.com"),
  };
}

function makeAbsoluteUrl(value, baseUrl) {
  const url = toUrl(value, baseUrl);
  return url ? url.toString() : null;
}

function cssToken(value) {
  return String(value || "").replace(/[^a-zA-Z0-9_-]/g, "\\$&");
}

function selectorForElement($, element) {
  if (!element) return null;
  const tag = element.tagName?.toLowerCase?.() || element.name || "div";
  const id = $(element).attr("id");
  if (id && id.length < 80) return `${tag}#${cssToken(id)}`;

  for (const attr of ["data-job-id", "data-job", "data-posting-id", "data-testid", "data-test"]) {
    const value = $(element).attr(attr);
    if (value) return `${tag}[${attr}${value.length < 80 ? `="${cssToken(value)}"` : ""}]`;
  }

  const classes = String($(element).attr("class") || "")
    .split(/\s+/)
    .filter(Boolean)
    .filter((className) => className.length < 50 && /job|career|position|opening|posting|role|card|list|table|row|item/i.test(className))
    .slice(0, 2);

  if (classes.length > 0) return `${tag}.${classes.map(cssToken).join(".")}`;
  return tag;
}

function nthSelector(tag, index) {
  return `${tag}:nth-child(${index + 1})`;
}

function hasSearchFilter($) {
  let found = false;

  $("input,select,button,[role='search'],[aria-label]").each((_, element) => {
    const tag = element.tagName?.toLowerCase?.() || element.name || "";
    const attrs = ["type", "name", "id", "class", "placeholder", "aria-label", "data-testid"]
      .map((attr) => $(element).attr(attr) || "")
      .join(" ")
      .toLowerCase();
    const text = $(element).text().toLowerCase();

    if (tag === "select" && /location|department|team|category|filter|job|role/.test(attrs)) found = true;
    if (/search|filter|location|department|team|keyword|category/.test(`${attrs} ${text}`)) found = true;
  });

  return found;
}

function detectPaginationPattern($, html) {
  const queryParams = ["skip", "page", "p", "start", "offset"];

  for (const element of $("a[href]").toArray()) {
    const href = $(element).attr("href") || "";
    const url = toUrl(href, "https://example.com/");
    if (!url) continue;

    for (const param of queryParams) {
      if (url.searchParams.has(param)) return `?${param}=`;
    }
  }

  const normalized = basicDecode(html);
  for (const param of queryParams) {
    if (new RegExp(`[?&]${param}=`, "i").test(normalized)) return `?${param}=`;
  }

  if (/load more|show more|view more/i.test($("body").text())) return "load_more";
  if (/hasNextPage|endCursor|nextCursor|pagination[^"'<>]{0,80}cursor|cursor[^"'<>]{0,80}pagination/i.test(normalized)) return "cursor";

  return "none";
}

function headerIndex(headers, pattern) {
  return headers.findIndex((header) => pattern.test(header));
}

function analyzeTables($, finalUrl) {
  let best = null;

  $("table").each((_, table) => {
    const $table = $(table);
    const rows = $table.find("tbody tr").length > 0 ? $table.find("tbody tr").toArray() : $table.find("tr").toArray();
    const headers = $table.find("th").toArray().map((th) => $(th).text().trim().toLowerCase());
    const titleIndex = headerIndex(headers, /title|job|position|role|opening/);
    const locationIndex = headerIndex(headers, /location|office|city|region|remote/);

    const jobRows = rows.filter((row) => {
      const $row = $(row);
      const text = $row.text().replace(/\s+/g, " ").trim();
      const href = $row.find("a[href]").first().attr("href") || "";
      if (!text || text.length < 8) return false;
      if (JOB_LINK_PATTERN.test(href)) return true;
      if (titleIndex >= 0 && $row.find("td").length > titleIndex) return true;
      return JOB_TEXT_PATTERN.test(text) && $row.find("a[href]").length > 0;
    });

    const score = jobRows.length + (titleIndex >= 0 ? 3 : 0) + (locationIndex >= 0 ? 1 : 0);
    if (jobRows.length === 0 || score < 2) return;

    const firstRow = $(jobRows[0]);
    const firstLink = firstRow.find("a[href]").first();
    const tableSelector = selectorForElement($, table);
    const hasTbody = $table.find("tbody").length > 0;
    const rowSelector = `${tableSelector} ${hasTbody ? "tbody " : ""}tr`;
    const titleSelector = titleIndex >= 0 ? `${nthSelector("td", titleIndex)} a, ${nthSelector("td", titleIndex)}` : "a";
    const locationSelector = locationIndex >= 0 ? nthSelector("td", locationIndex) : null;

    const candidate = {
      jobCount: jobRows.length,
      jobLinkPattern: makeAbsoluteUrl(firstLink.attr("href"), finalUrl),
      fingerprint: {
        jobContainerSelector: rowSelector,
        titleSelector,
        locationSelector,
        linkSelector: "a[href]",
      },
      score,
    };

    if (!best || candidate.score > best.score) best = candidate;
  });

  return best;
}

function closestJobContainer($, anchor) {
  const parents = $(anchor).parents("li,article,section,div").toArray();

  for (const parent of parents) {
    const classOrId = `${$(parent).attr("class") || ""} ${$(parent).attr("id") || ""} ${Object.keys(parent.attribs || {}).join(" ")}`;
    if (/job|career|position|opening|posting|role|card|item/i.test(classOrId)) return parent;
  }

  return parents[0] || anchor;
}

function looksLikeJobAnchor($, anchor) {
  const href = $(anchor).attr("href") || "";
  const text = $(anchor).text().replace(/\s+/g, " ").trim();
  const aria = $(anchor).attr("aria-label") || "";
  const combined = `${href} ${text} ${aria}`;
  const url = toUrl(href, "https://example.com/");
  const path = url?.pathname.replace(/\/+$/g, "").toLowerCase() || "";
  const genericPaths = new Set([
    "",
    "/career",
    "/careers",
    "/jobs",
    "/career/jobs",
    "/careers/jobs",
    "/careers/search",
    "/jobs/search",
    "/company/careers",
    "/open-positions",
    "/careers/open-positions",
  ]);

  if (!href || href.startsWith("#") || href.startsWith("mailto:") || href.startsWith("tel:")) return false;
  if (GENERIC_JOB_LINK_TEXT.test(text)) return false;
  if (genericPaths.has(path) && (!text || text.length < 45)) return false;
  if (JOB_LINK_PATTERN.test(href) && text.length >= 3 && text.length <= 140) return true;
  if (/\b(apply|job|position|role|opening)\b/i.test(combined) && text.length >= 8 && text.length <= 140) return true;

  return false;
}

function analyzeLists($, finalUrl) {
  const anchors = $("a[href]").toArray().filter((anchor) => looksLikeJobAnchor($, anchor));
  const byHref = new Map();

  for (const anchor of anchors) {
    const href = makeAbsoluteUrl($(anchor).attr("href"), finalUrl);
    if (!href || byHref.has(href)) continue;

    const container = closestJobContainer($, anchor);
    const containerText = $(container).text().replace(/\s+/g, " ").trim();
    if (containerText.length > 1200) continue;

    byHref.set(href, { href, anchor, container });
  }

  const items = [...byHref.values()];
  if (items.length === 0) return null;

  const first = items[0];
  const containerSelector = selectorForElement($, first.container);
  const titleSelector = selectorForElement($, first.anchor);
  const containerText = $(first.container).text().toLowerCase();
  const locationSelector = /remote|hybrid|onsite|location|office|united states|new york|san francisco|london/i.test(containerText)
    ? "[class*=\"location\"], [data-testid*=\"location\"], .location"
    : null;

  return {
    jobCount: items.length,
    jobLinkPattern: first.href,
    fingerprint: {
      jobContainerSelector: containerSelector,
      titleSelector,
      locationSelector,
      linkSelector: "a[href]",
    },
  };
}

function extractApiEndpointHints($, html, finalUrl, website) {
  const hints = [];
  const seen = new Set();
  const final = toUrl(finalUrl);
  const websiteUrl = toUrl(website);
  const baseHosts = [final?.hostname, websiteUrl?.hostname].filter(Boolean);

  const isUrlLikeHint = (value) => {
    const cleaned = cleanCandidate(value);
    if (!cleaned || /\s/.test(cleaned)) return false;
    if (/^(?:https?:)?\/\//i.test(cleaned)) return true;
    if (cleaned.startsWith("/") || cleaned.startsWith("./") || cleaned.startsWith("../")) return true;
    return /^[a-zA-Z0-9_.~-]+\/[a-zA-Z0-9_./~?=&%-]+$/.test(cleaned);
  };

  const addHint = (value, source = "generic") => {
    if (!isUrlLikeHint(value)) return;

    const url = toUrl(value, finalUrl);
    if (!url) return;
    if (isLikelyAsset(url) && !/\/_next\/data\//i.test(url.pathname)) return;
    if (!baseHosts.some((host) => sameSite(url.hostname, host))) return;
    const serialized = url.toString();
    if (seen.has(serialized)) return;
    if (!API_HINT_PATTERNS.some((pattern) => pattern.test(serialized))) return;
    if (source !== "call" && !/\/api\/|\.json(?:[?#]|$)/i.test(serialized)) return;

    seen.add(serialized);
    hints.push(serialized);
  };

  const scripts = $("script").toArray().map((script) => $(script).html() || "").join("\n");
  const normalized = basicDecode(scripts);

  const patterns = [
    /(?:fetch|axios\.(?:get|post|request)|request)\(\s*["'`]([^"'`]+)["'`]/gi,
    /\.open\(\s*["'`][A-Z]+["'`]\s*,\s*["'`]([^"'`]+)["'`]/gi,
    /\burl\s*:\s*["'`]([^"'`]+)["'`]/gi,
    /["'`]([^"'`<>]*(?:\/api\/|jobs?\.json|careers?\.json|positions?\.json|job-postings?|openings?|vacancies?|requisitions?)[^"'`<>]*)["'`]/gi,
  ];

  for (const [index, pattern] of patterns.entries()) {
    const source = index <= 1 ? "call" : "generic";
    for (const match of normalized.matchAll(pattern)) addHint(match[1], source);
  }

  return hints.slice(0, 25);
}

function detectJsRendered($, html, jobCount, apiEndpointHints) {
  if (jobCount > 0 || apiEndpointHints.length > 0) return false;

  const visibleText = stripToVisibleText(html);
  const scriptCount = $("script[src]").length;
  const appRoots = $("#__next, #root, #app, [data-reactroot], [ng-version]").length;
  const jobishText = (visibleText.match(/\b(job|jobs|career|careers|opening|position|role)\b/gi) || []).length;
  const bundleHints = /\/_next\/static\/|\/static\/js\/|webpack|vite|data-reactroot|__NEXT_DATA__/i.test(html);

  return (visibleText.length < 1800 && scriptCount >= 3 && (appRoots > 0 || bundleHints)) || (visibleText.length < 600 && jobishText > 0);
}

function classifyPage({ html, finalUrl, redirected, requestedUrl, atsLinks, tableAnalysis, listAnalysis, apiEndpointHints, blockedReason }) {
  if (blockedReason) return "blocked";

  const finalAtsKind = atsKindForUrl(finalUrl);
  const requestedHost = toUrl(requestedUrl)?.hostname;
  const finalHost = toUrl(finalUrl)?.hostname;
  if (redirected && finalAtsKind && requestedHost && finalHost && !sameSite(finalHost, requestedHost)) {
    return "redirect_to_ats";
  }

  const references = contentReferences(html, finalUrl);
  if (references.greenhouse) return "greenhouse_embed";
  if (references.ashby) return "ashby_embed";
  if (references.lever) return "lever_embed";
  if (references.workday) return "workday";
  if (references.icims) return "icims";
  if (references.smartrecruiters) return "smartrecruiters";
  if (references.bamboohr) return "bamboohr";

  if (atsLinks.length > 0) return "redirect_to_ats";
  if (tableAnalysis) return "custom_table";
  if (listAnalysis && listAnalysis.jobCount >= 2) return "custom_list";
  if (apiEndpointHints.length > 0) return "custom_api";
  if (listAnalysis) return "custom_list";

  return null;
}

function analyzeStructure(company, page) {
  if (page.blocked) {
    return emptyResult(company, page, "blocked", "blocked status");
  }

  if (!page.found) {
    return emptyResult(company, page, "not_found", "careers page not found");
  }

  const blockedReason = detectBlockedContent(page.html);
  if (blockedReason) {
    return emptyResult(company, page, "blocked", blockedReason);
  }

  const $ = cheerio.load(page.html);
  const urls = extractUrlCandidates($, page.html, page.careersUrl);
  const atsLinks = extractAtsLinks(urls, page.careersUrl);
  const tableAnalysis = analyzeTables($, page.careersUrl);
  const listAnalysis = analyzeLists($, page.careersUrl);
  const apiEndpointHints = extractApiEndpointHints($, page.html, page.careersUrl, company.website);
  const jobCount = Math.max(tableAnalysis?.jobCount || 0, listAnalysis?.jobCount || 0);

  let structureType = classifyPage({
    html: page.html,
    finalUrl: page.careersUrl,
    redirected: page.redirected,
    requestedUrl: page.requestedUrl,
    atsLinks,
    tableAnalysis,
    listAnalysis,
    apiEndpointHints,
    blockedReason,
  });

  if (!structureType) {
    structureType = detectJsRendered($, page.html, jobCount, apiEndpointHints) ? "js_rendered" : "other";
  }

  const fingerprint = structureType === "custom_table"
    ? tableAnalysis?.fingerprint
    : ["custom_list", "custom_api"].includes(structureType)
      ? listAnalysis?.fingerprint || emptyFingerprint()
      : emptyFingerprint();

  return {
    id: company.id,
    name: company.name,
    website: company.website,
    requestedUrl: page.requestedUrl,
    careersUrl: page.careersUrl,
    httpStatus: page.httpStatus,
    redirected: page.redirected,
    structureType,
    jobCount,
    hasSearchFilter: hasSearchFilter($),
    paginationPattern: detectPaginationPattern($, page.html),
    jobLinkPattern: tableAnalysis?.jobLinkPattern || listAnalysis?.jobLinkPattern || null,
    apiEndpointHints,
    atsLinks,
    fingerprint,
    signals: {
      blockedReason,
      htmlBytes: page.html.length,
      visibleTextChars: stripToVisibleText(page.html).length,
      scriptCount: $("script").length,
      linkCount: $("a[href]").length,
    },
    triedCareersUrls: page.tried,
  };
}

function emptyFingerprint() {
  return {
    jobContainerSelector: null,
    titleSelector: null,
    locationSelector: null,
    linkSelector: null,
  };
}

function emptyResult(company, page, structureType, reason) {
  return {
    id: company.id,
    name: company.name,
    website: company.website,
    requestedUrl: page.requestedUrl || null,
    careersUrl: page.careersUrl || null,
    httpStatus: page.httpStatus || null,
    redirected: page.redirected || false,
    structureType,
    jobCount: 0,
    hasSearchFilter: false,
    paginationPattern: "none",
    jobLinkPattern: null,
    apiEndpointHints: [],
    atsLinks: [],
    fingerprint: emptyFingerprint(),
    signals: { reason },
    triedCareersUrls: page.tried || [],
  };
}

function logResult(result) {
  const icon = result.structureType === "not_found" || result.structureType === "blocked" ? "✗" : "✓";
  const pagination = result.paginationPattern === "none" ? "no pagination" : `${result.paginationPattern} pagination`;
  console.log(`${icon} ${result.name} — ${result.structureType} — ${result.jobCount} jobs — ${pagination}`);
}

async function processCompany(company) {
  const page = await findCareersPage(company);
  const result = analyzeStructure(company, page);
  logResult(result);
  return result;
}

function summarize(results) {
  const byType = Object.fromEntries(STRUCTURE_TYPES.map((type) => [type, 0]));
  for (const result of results) {
    byType[result.structureType] = (byType[result.structureType] || 0) + 1;
  }

  return {
    total: results.length,
    byType,
    scrapeable: results.filter((result) => SCRAPEABLE_TYPES.has(result.structureType)).length,
    requiresJS: byType.js_rendered || 0,
    blocked: byType.blocked || 0,
    notFound: byType.not_found || 0,
  };
}

function printSummary(summary) {
  console.log("");
  console.log("Summary");
  console.log(`Total: ${summary.total}`);
  for (const [type, count] of Object.entries(summary.byType)) {
    console.log(`- ${type}: ${count}`);
  }
  console.log(`Scrapeable: ${summary.scrapeable}`);
  console.log(`Requires JS: ${summary.requiresJS}`);
  console.log(`Blocked: ${summary.blocked}`);
  console.log(`Not found: ${summary.notFound}`);
}

async function main() {
  const companies = JSON.parse(await readFile(COMPANIES_PATH, "utf8"));
  const results = [];

  for (let index = 0; index < companies.length; index += BATCH_SIZE) {
    const batch = companies.slice(index, index + BATCH_SIZE);

    for (const company of batch) {
      results.push(await processCompany(company));
    }

    if (index + BATCH_SIZE < companies.length) {
      await sleep(BATCH_DELAY_MS);
    }
  }

  const summary = summarize(results);
  const report = {
    summary,
    companies: results,
  };

  await writeFile(REPORT_PATH, `${JSON.stringify(report, null, 2)}\n`);
  printSummary(summary);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
