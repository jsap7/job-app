import { readFile, writeFile } from "node:fs/promises";

const COMPANIES_PATH = new URL("../data/companies.json", import.meta.url);
const REPORT_PATH = new URL("../data/ats-report.json", import.meta.url);

const CAREERS_PATHS = ["/careers", "/jobs", "/work-with-us", "/join", "/about/careers"];
const BATCH_SIZE = 3;
const BATCH_DELAY_MS = 1000;
const REQUEST_TIMEOUT_MS = 8000;
const RETRY_DELAY_MS = 2000;
const USER_AGENT = "meerko-ats-detector/1.0";

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function slugify(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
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

function basicHtmlDecode(value) {
  return String(value || "")
    .replace(/&amp;/gi, "&")
    .replace(/&#x2F;/gi, "/")
    .replace(/&#47;/g, "/")
    .replace(/\\u002F/gi, "/")
    .replace(/\\\//g, "/");
}

function cleanUrlCandidate(value) {
  return basicHtmlDecode(value)
    .trim()
    .replace(/[),.;\]}]+$/g, "");
}

function cleanSlug(value) {
  const slug = basicHtmlDecode(value)
    .trim()
    .replace(/^\/+|\/+$/g, "")
    .split(/[/?#]/)[0]
    .trim();

  return slug || null;
}

function toUrl(value) {
  const cleaned = cleanUrlCandidate(value);
  if (!cleaned) return null;

  const absolute = cleaned.startsWith("//") ? `https:${cleaned}` : cleaned;
  if (!/^https?:\/\//i.test(absolute)) return null;

  try {
    return new URL(absolute);
  } catch {
    return null;
  }
}

function extractCandidateUrls(html) {
  const normalized = basicHtmlDecode(html);
  const urls = [];
  const seen = new Set();
  const push = (value) => {
    const cleaned = cleanUrlCandidate(value);
    if (!cleaned || seen.has(cleaned)) return;
    seen.add(cleaned);
    urls.push(cleaned);
  };

  const attrPattern = /\b(?:href|src)=["']([^"']+)["']/gi;
  for (const match of normalized.matchAll(attrPattern)) {
    push(match[1]);
  }

  const atsUrlPattern = /(?:https?:)?\/\/(?:boards\.greenhouse\.io|job-boards\.greenhouse\.io|jobs\.ashbyhq\.com|jobs\.lever\.co)[^\s"'<>\\]+/gi;
  for (const match of normalized.matchAll(atsUrlPattern)) {
    push(match[0]);
  }

  return urls;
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
    .filter(Boolean);
}

function greenhouseSlug(value) {
  const url = toUrl(value);
  if (!url) return null;

  const host = url.hostname.toLowerCase();
  if (host !== "boards.greenhouse.io" && host !== "job-boards.greenhouse.io") return null;

  const forParam = cleanSlug(url.searchParams.get("for"));
  if (forParam) return forParam;

  const [first] = pathSegments(url);
  if (!first || first === "embed") return null;
  return cleanSlug(first);
}

function ashbySlug(value) {
  const url = toUrl(value);
  if (!url || url.hostname.toLowerCase() !== "jobs.ashbyhq.com") return null;

  const hostedName = cleanSlug(url.searchParams.get("organizationHostedJobsPageName"));
  if (hostedName) return hostedName;

  const [first] = pathSegments(url);
  return cleanSlug(first);
}

function leverSlug(value) {
  const url = toUrl(value);
  if (!url || url.hostname.toLowerCase() !== "jobs.lever.co") return null;

  const [first] = pathSegments(url);
  return cleanSlug(first);
}

function detectAts(html, finalUrl) {
  const normalizedHtml = basicHtmlDecode(html);
  const sources = [finalUrl, ...extractCandidateUrls(normalizedHtml)].filter(Boolean);
  const platformExtractors = [
    ["greenhouse", greenhouseSlug],
    ["ashby", ashbySlug],
    ["lever", leverSlug],
  ];

  for (const [ats, extractSlug] of platformExtractors) {
    for (const source of sources) {
      const slug = extractSlug(source);
      if (slug) return { ats, slug, source };
    }
  }

  const combined = `${finalUrl || ""}\n${normalizedHtml}`.toLowerCase();
  if (combined.includes("myworkdayjobs.com")) {
    return { ats: "workday", slug: null, source: "html" };
  }

  return { ats: "custom", slug: null, source: null };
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

async function fetchJson(url) {
  const result = await fetchText(url, { accept: "application/json" });
  if (!result.ok) return { ...result, json: null };

  try {
    return { ...result, json: JSON.parse(result.body) };
  } catch {
    return { ...result, json: null, error: "invalid json" };
  }
}

async function findCareersPage(company) {
  const candidates = careersCandidates(company.website);
  const tried = [];

  for (const url of candidates) {
    const result = await fetchText(url);
    tried.push({
      url,
      status: result.status,
      finalUrl: result.finalUrl,
      attempts: result.attempts,
      error: result.error || null,
    });

    if (result.ok) {
      return {
        careersUrl: url,
        finalUrl: result.finalUrl,
        html: result.body,
        tried,
      };
    }
  }

  return {
    careersUrl: null,
    finalUrl: null,
    html: "",
    tried,
  };
}

function verificationEndpoint(ats, slug) {
  const encoded = encodeURIComponent(slug);

  if (ats === "greenhouse") {
    return `https://boards-api.greenhouse.io/v1/boards/${encoded}/jobs`;
  }

  if (ats === "ashby") {
    return `https://jobs.ashbyhq.com/api/non-user-facing/posting-group/job-postings?organizationHostedJobsPageName=${encoded}`;
  }

  if (ats === "lever") {
    return `https://api.lever.co/v0/postings/${encoded}?mode=json`;
  }

  return null;
}

function jobCountForResponse(ats, json) {
  if (ats === "greenhouse" && Array.isArray(json?.jobs)) return json.jobs.length;
  if (ats === "ashby" && Array.isArray(json?.jobPostings)) return json.jobPostings.length;
  if (ats === "lever" && Array.isArray(json)) return json.length;
  return null;
}

function slugCandidates(company, detectedSlug) {
  const candidates = [
    detectedSlug,
    String(company.name || "").toLowerCase(),
    slugify(company.name),
    company.id,
  ];

  const seen = new Set();
  return candidates
    .map((value) => cleanSlug(value))
    .filter(Boolean)
    .filter((value) => {
      const key = value.toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
}

async function verifyAts(company, detected) {
  const attempts = [];

  for (const slug of slugCandidates(company, detected.slug)) {
    const endpoint = verificationEndpoint(detected.ats, slug);
    const result = await fetchJson(endpoint);
    const jobCount = result.ok ? jobCountForResponse(detected.ats, result.json) : null;
    const valid = Number.isInteger(jobCount) && jobCount > 0;

    attempts.push({
      slug,
      endpoint,
      status: result.status,
      finalUrl: result.finalUrl,
      attempts: result.attempts,
      jobCount,
      valid,
      error: result.error || null,
    });

    if (valid) {
      return {
        verified: true,
        ats: detected.ats,
        atsSlug: slug,
        jobCount,
        endpoint,
        attempts,
      };
    }
  }

  return {
    verified: false,
    ats: detected.ats,
    atsSlug: null,
    jobCount: 0,
    endpoint: null,
    attempts,
  };
}

function verificationFailureReason(attempts) {
  if (attempts.some((attempt) => attempt.jobCount === 0)) return "0 jobs returned";
  if (attempts.some((attempt) => attempt.error === "timeout")) return "verification timed out";

  const statuses = [...new Set(attempts.map((attempt) => attempt.status).filter(Boolean))];
  if (statuses.length > 0) return `verification returned HTTP ${statuses.join("/")}`;

  const errors = [...new Set(attempts.map((attempt) => attempt.error).filter(Boolean))];
  if (errors.length > 0) return errors.join(", ");

  return "verification failed";
}

function companyLogLine(result) {
  if (result.status === "verified") {
    return `✓ ${result.name} — ${result.ats} (${result.atsSlug}) — ${result.jobCount} jobs`;
  }

  if (result.status === "workday") {
    return `✗ ${result.name} — workday, skipping`;
  }

  if (result.status === "custom") {
    return `✗ ${result.name} — custom careers page, skipping`;
  }

  if (result.status === "not_found") {
    return `✗ ${result.name} — careers page not found`;
  }

  if (result.status === "unverified") {
    return `✗ ${result.name} — detected ${result.detected?.ats} but ${result.reason}, skipping`;
  }

  return `✗ ${result.name} — ${result.reason || "skipping"}`;
}

async function processCompany(company) {
  try {
    const page = await findCareersPage(company);
    const baseResult = {
      id: company.id,
      name: company.name,
      website: company.website,
      careersUrl: page.careersUrl,
      finalUrl: page.finalUrl,
      triedCareersUrls: page.tried,
      detected: null,
      verificationAttempts: [],
      ats: null,
      atsSlug: null,
      jobCount: 0,
      status: null,
      reason: null,
    };

    if (!page.careersUrl) {
      const result = { ...baseResult, status: "not_found", reason: "careers page not found" };
      console.log(companyLogLine(result));
      return result;
    }

    const detected = detectAts(page.html, page.finalUrl);
    baseResult.detected = detected;

    if (detected.ats === "workday") {
      const result = { ...baseResult, status: "workday", reason: "workday" };
      console.log(companyLogLine(result));
      return result;
    }

    if (detected.ats === "custom") {
      const result = { ...baseResult, status: "custom", reason: "custom careers page" };
      console.log(companyLogLine(result));
      return result;
    }

    const verification = await verifyAts(company, detected);
    baseResult.verificationAttempts = verification.attempts;

    if (verification.verified) {
      const result = {
        ...baseResult,
        status: "verified",
        reason: "verified",
        ats: verification.ats,
        atsSlug: verification.atsSlug,
        jobCount: verification.jobCount,
        endpoint: verification.endpoint,
      };
      console.log(companyLogLine(result));
      return result;
    }

    const reason = verificationFailureReason(verification.attempts);
    const result = { ...baseResult, status: "unverified", reason };
    console.log(companyLogLine(result));
    return result;
  } catch (error) {
    const result = {
      id: company.id,
      name: company.name,
      website: company.website,
      careersUrl: null,
      finalUrl: null,
      triedCareersUrls: [],
      detected: null,
      verificationAttempts: [],
      ats: null,
      atsSlug: null,
      jobCount: 0,
      status: "error",
      reason: error?.message || "unexpected error",
    };
    console.log(companyLogLine(result));
    return result;
  }
}

function summarize(results) {
  const verified = results.filter((result) => result.status === "verified");
  const byAts = {
    greenhouse: verified.filter((result) => result.ats === "greenhouse").length,
    ashby: verified.filter((result) => result.ats === "ashby").length,
    lever: verified.filter((result) => result.ats === "lever").length,
  };

  return {
    totalCompanies: results.length,
    verified: verified.length,
    verifiedByAts: byAts,
    skippedWorkday: results.filter((result) => result.status === "workday").length,
    skippedCustom: results.filter((result) => result.status === "custom").length,
    skippedNotFound: results.filter((result) => result.status === "not_found").length,
    skippedUnverified: results.filter((result) => result.status === "unverified").length,
    errors: results.filter((result) => result.status === "error").length,
    verifiedCompanies: verified.map((result) => ({
      id: result.id,
      name: result.name,
      careersUrl: result.careersUrl,
      ats: result.ats,
      atsSlug: result.atsSlug,
      jobCount: result.jobCount,
    })),
  };
}

function printSummary(summary) {
  console.log("");
  console.log("Summary");
  console.log(`Total verified: ${summary.verified} (greenhouse: ${summary.verifiedByAts.greenhouse}, ashby: ${summary.verifiedByAts.ashby}, lever: ${summary.verifiedByAts.lever})`);
  console.log(`Total skipped — workday: ${summary.skippedWorkday}`);
  console.log(`Total skipped — custom: ${summary.skippedCustom}`);
  console.log(`Total skipped — not found: ${summary.skippedNotFound}`);
  console.log(`Total skipped — unverified ATS: ${summary.skippedUnverified}`);
  if (summary.errors > 0) console.log(`Total errors: ${summary.errors}`);

  console.log("");
  console.log("Verified companies with job counts:");
  if (summary.verifiedCompanies.length === 0) {
    console.log("None");
    return;
  }

  for (const company of summary.verifiedCompanies) {
    console.log(`- ${company.name}: ${company.ats} (${company.atsSlug}) — ${company.jobCount} jobs`);
  }
}

function applyResultsToCompanies(companies, results) {
  const resultsById = new Map(results.map((result) => [result.id, result]));

  return companies.map((company) => {
    const result = resultsById.get(company.id);
    if (result?.status === "verified") {
      return {
        ...company,
        careersUrl: result.careersUrl,
        ats: result.ats,
        atsSlug: result.atsSlug,
      };
    }

    return {
      ...company,
      careersUrl: null,
      ats: null,
      atsSlug: null,
    };
  });
}

async function main() {
  const companies = JSON.parse(await readFile(COMPANIES_PATH, "utf8"));
  const results = [];

  for (let index = 0; index < companies.length; index += BATCH_SIZE) {
    const batch = companies.slice(index, index + BATCH_SIZE);
    const batchResults = await Promise.all(batch.map(processCompany));
    results.push(...batchResults);

    if (index + BATCH_SIZE < companies.length) {
      await sleep(BATCH_DELAY_MS);
    }
  }

  const summary = summarize(results);
  const updatedCompanies = applyResultsToCompanies(companies, results);
  const report = {
    generatedAt: new Date().toISOString(),
    summary,
    results,
  };

  await writeFile(COMPANIES_PATH, `${JSON.stringify(updatedCompanies, null, 2)}\n`);
  await writeFile(REPORT_PATH, `${JSON.stringify(report, null, 2)}\n`);

  printSummary(summary);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
