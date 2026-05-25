import { readdir, readFile, writeFile } from "node:fs/promises";

const SCRIPT_DIR = new URL("./", import.meta.url);
const DATA_DIR = new URL("../data/", import.meta.url);
const SELF = "audit-scraping.js";

function dataPath(filename) {
  return new URL(filename, DATA_DIR);
}

function scriptPath(filename) {
  return new URL(filename, SCRIPT_DIR);
}

async function readJson(filename, fallback) {
  try {
    return JSON.parse(await readFile(dataPath(filename), "utf8"));
  } catch (error) {
    if (error?.code === "ENOENT") return fallback;
    throw error;
  }
}

function generatedTime(report) {
  const time = Date.parse(report?.generatedAt || "");
  return Number.isFinite(time) ? time : 0;
}

function jobsMetric(report) {
  const summary = report?.summary || {};
  return summary.totalJobsScraped
    ?? summary.totalJobsFetched
    ?? summary.totalNewJobsAdded
    ?? summary.jobsAdded
    ?? null;
}

function latestReport(reports, predicate) {
  return reports
    .filter(predicate)
    .sort((a, b) => generatedTime(b) - generatedTime(a))[0] || null;
}

function reportWithMaxTargets(reports, predicate) {
  return reports
    .filter(predicate)
    .sort((a, b) => {
      const targetDelta = (b?.summary?.targetCompanies || 0) - (a?.summary?.targetCompanies || 0);
      return targetDelta || generatedTime(b) - generatedTime(a);
    })[0] || null;
}

function unique(values) {
  return [...new Set(values.filter(Boolean))];
}

function idsByStructure(careersReport, structureType) {
  return (careersReport.companies || [])
    .filter((company) => company.structureType === structureType)
    .map((company) => company.id);
}

function idsByStructures(careersReport, structureTypes) {
  const allowed = new Set(structureTypes);
  return (careersReport.companies || [])
    .filter((company) => allowed.has(company.structureType))
    .map((company) => company.id);
}

function extractConstBlock(source, name) {
  const start = source.indexOf(`const ${name}`);
  if (start === -1) return null;

  const equals = source.indexOf("=", start);
  if (equals === -1) return null;

  const openIndex = source.slice(equals + 1).search(/[\[{]/);
  if (openIndex === -1) return null;

  const blockStart = equals + 1 + openIndex;
  const opener = source[blockStart];
  const closer = opener === "{" ? "}" : "]";
  let depth = 0;
  let quote = null;
  let escaped = false;
  let lineComment = false;
  let blockComment = false;

  for (let index = blockStart; index < source.length; index += 1) {
    const char = source[index];
    const next = source[index + 1];

    if (lineComment) {
      if (char === "\n") lineComment = false;
      continue;
    }

    if (blockComment) {
      if (char === "*" && next === "/") {
        blockComment = false;
        index += 1;
      }
      continue;
    }

    if (quote) {
      if (escaped) {
        escaped = false;
      } else if (char === "\\") {
        escaped = true;
      } else if (char === quote) {
        quote = null;
      }
      continue;
    }

    if (char === "/" && next === "/") {
      lineComment = true;
      index += 1;
      continue;
    }

    if (char === "/" && next === "*") {
      blockComment = true;
      index += 1;
      continue;
    }

    if (char === "'" || char === '"' || char === "`") {
      quote = char;
      continue;
    }

    if (char === opener) depth += 1;
    if (char === closer) {
      depth -= 1;
      if (depth === 0) return source.slice(blockStart, index + 1);
    }
  }

  return null;
}

function stringArrayValues(source, name) {
  const block = extractConstBlock(source, name);
  if (!block) return [];

  return unique([...block.matchAll(/["']([^"']+)["']/g)].map((match) => match[1]));
}

function readQuoted(text, start) {
  const quote = text[start];
  let escaped = false;
  let value = "";

  for (let index = start + 1; index < text.length; index += 1) {
    const char = text[index];
    if (escaped) {
      value += char;
      escaped = false;
      continue;
    }
    if (char === "\\") {
      escaped = true;
      continue;
    }
    if (char === quote) return [value, index + 1];
    value += char;
  }

  return [value, text.length];
}

function skipSpaceAndComments(text, start) {
  let index = start;

  while (index < text.length) {
    if (/\s/.test(text[index])) {
      index += 1;
      continue;
    }
    if (text[index] === "/" && text[index + 1] === "/") {
      index = text.indexOf("\n", index + 2);
      if (index === -1) return text.length;
      continue;
    }
    if (text[index] === "/" && text[index + 1] === "*") {
      const end = text.indexOf("*/", index + 2);
      index = end === -1 ? text.length : end + 2;
      continue;
    }
    return index;
  }

  return index;
}

function objectTopLevelKeys(source, name) {
  const block = extractConstBlock(source, name);
  if (!block || block[0] !== "{") return [];

  const keys = [];
  let index = 1;

  while (index < block.length - 1) {
    index = skipSpaceAndComments(block, index);
    if (block[index] === ",") {
      index += 1;
      continue;
    }
    if (block[index] === "}") break;

    let key = null;
    if (block[index] === '"' || block[index] === "'") {
      const [quoted, after] = readQuoted(block, index);
      key = quoted;
      index = after;
    } else {
      const match = /^[A-Za-z_$][\w$-]*/.exec(block.slice(index));
      if (match) {
        key = match[0];
        index += key.length;
      }
    }

    index = skipSpaceAndComments(block, index);
    if (!key || block[index] !== ":") {
      index += 1;
      continue;
    }

    keys.push(key);
    index += 1;

    let depth = 1;
    let quote = null;
    let escaped = false;
    let lineComment = false;
    let blockComment = false;

    while (index < block.length) {
      const char = block[index];
      const next = block[index + 1];

      if (lineComment) {
        if (char === "\n") lineComment = false;
        index += 1;
        continue;
      }
      if (blockComment) {
        if (char === "*" && next === "/") {
          blockComment = false;
          index += 2;
        } else {
          index += 1;
        }
        continue;
      }
      if (quote) {
        if (escaped) {
          escaped = false;
        } else if (char === "\\") {
          escaped = true;
        } else if (char === quote) {
          quote = null;
        }
        index += 1;
        continue;
      }

      if (char === "/" && next === "/") {
        lineComment = true;
        index += 2;
        continue;
      }
      if (char === "/" && next === "*") {
        blockComment = true;
        index += 2;
        continue;
      }
      if (char === "'" || char === '"' || char === "`") {
        quote = char;
        index += 1;
        continue;
      }
      if (char === "{" || char === "[" || char === "(") depth += 1;
      if (char === "}" || char === "]" || char === ")") depth -= 1;
      if (depth === 1 && char === ",") {
        index += 1;
        break;
      }
      if (depth === 0) break;
      index += 1;
    }
  }

  return unique(keys);
}

function objectArrayIds(source, name) {
  const block = extractConstBlock(source, name);
  if (!block) return [];

  return unique([...block.matchAll(/\bid\s*:\s*["']([^"']+)["']/g)].map((match) => match[1]));
}

function playwrightExtendedTargets(careersReport, scrapeReports) {
  const existingJsRenderedIds = new Set([
    "spotify",
    "palantir",
    "qualcomm",
    "soundcloud",
    "wix",
    "airtable",
    "jetbrains",
    "geico",
  ]);
  const successfulExtendedIds = new Set(
    scrapeReports
      .filter((entry) => entry?.source === "playwright_extended")
      .flatMap((entry) => entry?.companies || [])
      .filter((company) => company.succeeded)
      .map((company) => company.id),
  );
  const failedIds = new Set(
    scrapeReports
      .flatMap((entry) => entry?.companies || [])
      .filter((company) => !company.succeeded)
      .map((company) => company.id),
  );
  const byId = new Map((careersReport.companies || []).map((company) => [company.id, company]));
  const targets = new Map();

  for (const id of failedIds) {
    const company = byId.get(id);
    if (company?.structureType === "custom_list" && !successfulExtendedIds.has(id)) {
      targets.set(id, company);
    }
  }

  for (const company of careersReport.companies || []) {
    if (
      company.structureType === "js_rendered"
      && !existingJsRenderedIds.has(company.id)
      && !successfulExtendedIds.has(company.id)
    ) {
      targets.set(company.id, company);
    }
  }

  return [...targets.keys()].sort();
}

function scriptEntry(definition) {
  const companies = unique(definition.companies || []);
  return {
    filename: definition.filename,
    purpose: definition.purpose,
    companiesCount: companies.length,
    companies,
    methods: definition.methods,
    reads: definition.reads,
    writes: definition.writes,
    command: definition.command,
    knownIssues: definition.knownIssues || [],
    estimatedJobs: definition.estimatedJobs ?? null,
  };
}

function buildRefreshPlan() {
  const phases = [
    {
      phase: 1,
      name: "Company metadata",
      scripts: ["enrich-companies.js", "enrich-failed.js", "fix-failed.js", "fix-logos.js"],
      canRunInParallel: false,
      estimatedMinutes: 25,
      notes: "Seeds companies.json, drains companies-failed.json, and normalizes logo URLs before careers discovery.",
    },
    {
      phase: 2,
      name: "Careers discovery",
      scripts: ["crawl-careers.js", "find-careers-urls.js", "detect-ats.js"],
      canRunInParallel: false,
      estimatedMinutes: 55,
      notes: "All three write companies.json or careers-report.json, so run them sequentially.",
    },
    {
      phase: 3,
      name: "Other-site investigation",
      scripts: ["investigate-other.js"],
      canRunInParallel: true,
      estimatedMinutes: 15,
      notes: "Can run after careers-report.json exists; it writes only investigation-report.json.",
    },
    {
      phase: 4,
      name: "Structured ATS ingestion",
      scripts: ["scrape-ats-apis.js", "scrape-smartrecruiters.js", "scrape-icims.js", "scrape-workday.js"],
      canRunInParallel: false,
      estimatedMinutes: 45,
      notes: "These all merge into jobs.json and update companies.json/scrape-report.json; avoid parallel writes.",
    },
    {
      phase: 5,
      name: "Custom and rendered ingestion",
      scripts: ["scrape-custom-list.js", "scrape-js-rendered.js", "scrape-playwright-extended.js"],
      canRunInParallel: false,
      estimatedMinutes: 60,
      notes: "scrape-playwright-extended has its own CONCURRENCY support and checkpoint file.",
    },
    {
      phase: 6,
      name: "Investigation-derived ingestion",
      scripts: ["scrape-investigation-easy.js", "scrape-investigation-medium.js"],
      canRunInParallel: false,
      estimatedMinutes: 35,
      notes: "These are job-producing follow-ups from investigate-other.js and share the same jobs/companies/report outputs as other scrapers.",
    },
    {
      phase: 7,
      name: "Coverage repair",
      scripts: ["sweep-empty-ats.js", "fix-undercounting.js", "scrape-targeted.js", "scrape-faang.js", "scrape-hard.js", "scrape-blocked.js"],
      canRunInParallel: false,
      estimatedMinutes: 105,
      notes: "Run after the broad scrapers so these scripts can focus on empty, undercounted, or blocked companies.",
    },
  ];

  return {
    phases,
    totalEstimatedMinutes: phases.reduce((sum, phase) => sum + phase.estimatedMinutes, 0),
    notes: "Only investigate-other.js is safe to overlap with later job ingestion. The job scrapers share data/jobs.json, data/companies.json, and data/scrape-report.json, so parallel runs can lose updates. Redundant or superseded areas: crawl-careers.js is the older broad discovery pass refined by find-careers-urls.js; detect-ats.js is partially superseded by scrape-ats-apis.js and sweep-empty-ats.js for Greenhouse/Ashby/Lever slugs; scrape-custom-list.js is the static first pass superseded for many failures by scrape-playwright-extended.js, fix-undercounting.js, scrape-targeted.js, scrape-faang.js, scrape-hard.js, and scrape-blocked.js; scrape-hard.js overlaps scrape-blocked.js for Bloomberg, Oracle, American Airlines, and Tesla.",
  };
}

async function main() {
  const scriptFiles = (await readdir(SCRIPT_DIR))
    .filter((filename) => filename.endsWith(".js"))
    .filter((filename) => filename !== SELF)
    .sort();
  const sources = Object.fromEntries(
    await Promise.all(scriptFiles.map(async (filename) => [filename, await readFile(scriptPath(filename), "utf8")])),
  );
  const companies = await readJson("companies.json", []);
  const failedCompanies = await readJson("companies-failed.json", []);
  const careersReport = await readJson("careers-report.json", { companies: [] });
  const jobs = await readJson("jobs.json", []);
  const rawScrapeReports = await readJson("scrape-report.json", []);
  const scrapeReports = Array.isArray(rawScrapeReports) ? rawScrapeReports : [rawScrapeReports].filter(Boolean);

  const allCompanyIds = companies.map((company) => company.id);
  const jobCounts = new Map();
  for (const job of Array.isArray(jobs) ? jobs : []) {
    if (!job?.companyId) continue;
    jobCounts.set(job.companyId, (jobCounts.get(job.companyId) || 0) + 1);
  }

  const customListReport = latestReport(scrapeReports, (report) => !report.source && !report.type && report?.summary?.targetCompanies);
  const jsRenderedReport = latestReport(scrapeReports, (report) => report.source === "js_rendered");
  const smartRecruitersReport = latestReport(scrapeReports, (report) => report.source === "smartrecruiters");
  const atsApiReport = latestReport(scrapeReports, (report) => report.type === "ats_api");
  const icimsReport = latestReport(scrapeReports, (report) => report.source === "icims");
  const playwrightExtendedReport = reportWithMaxTargets(scrapeReports, (report) => report.source === "playwright_extended");
  const emptySweepReport = latestReport(scrapeReports, (report) => report.type === "empty_ats_slug_sweep");
  const targetedReport = reportWithMaxTargets(scrapeReports, (report) => report.source === "targeted");
  const workdayFullReport = latestReport(scrapeReports, (report) => report.source === "workday" && report.mode !== "retry_failed");
  const blockedReport = latestReport(scrapeReports, (report) => report.source === "blocked_recovery");
  const faangReport = latestReport(scrapeReports, (report) => report.type === "faang_custom");
  const hardReport = latestReport(scrapeReports, (report) => report.type === "hard_targeted");
  const undercountReport = latestReport(scrapeReports, (report) => report.source === "fix_undercounting");
  const investigationEasyReport = reportWithMaxTargets(scrapeReports, (report) => report.source === "investigation_easy");
  const investigationMediumReport = latestReport(scrapeReports, (report) => report.source === "investigation_medium");

  const currentEmptyCompanyIds = companies
    .filter((company) => (jobCounts.get(company.id) || 0) === 0)
    .map((company) => company.id)
    .sort();

  const definitions = [
    {
      filename: "crawl-careers.js",
      purpose: "Broad careers-page crawler that classifies each company careers site into structure types.",
      companies: allCompanyIds,
      methods: ["fetch", "cheerio", "html_link_analysis"],
      reads: ["data/companies.json"],
      writes: ["data/careers-report.json"],
      command: "bun scripts/crawl-careers.js",
      knownIssues: [
        "Uses a short fixed list of careers paths and 8s request timeout, so it can miss sites that require overrides, JavaScript, or longer waits.",
        "Superseded for hard-coded URL corrections by find-careers-urls.js.",
      ],
    },
    {
      filename: "detect-ats.js",
      purpose: "Verifies Greenhouse, Ashby, and Lever ATS slugs from company websites/careers pages.",
      companies: allCompanyIds,
      methods: ["fetch", "greenhouse_api", "ashby_api", "lever_api"],
      reads: ["data/companies.json"],
      writes: ["data/companies.json", "data/ats-report.json"],
      command: "bun scripts/detect-ats.js",
      knownIssues: [
        "Only verifies Greenhouse, Ashby, and Lever; Workday and custom sites are intentionally skipped.",
        "applyResultsToCompanies clears careersUrl/ats/atsSlug for non-verified companies, so run before later scrapers restore specialized metadata.",
      ],
    },
    {
      filename: "enrich-companies.js",
      purpose: "Seeds company metadata from the built-in 223-company list using Wikidata/Wikipedia and website-derived fields.",
      companies: allCompanyIds,
      methods: ["wikidata_api", "wikipedia_api", "company_site_fetch"],
      reads: [],
      writes: ["data/companies.json", "data/companies-failed.json"],
      command: "bun scripts/enrich-companies.js",
      knownIssues: [
        "Initial pass can leave private or ambiguous companies in companies-failed.json for enrich-failed.js.",
        "The final success log subtracts failed from enriched, which can understate the displayed success count.",
      ],
    },
    {
      filename: "enrich-failed.js",
      purpose: "Drains companies-failed.json with known data, Wikipedia infobox parsing, company-site scraping, and Crunchbase fallback.",
      companies: failedCompanies.map((company) => company.id || company.partial?.id).filter(Boolean),
      methods: ["known_data", "wikipedia_infobox", "company_site_fetch", "crunchbase_cheerio"],
      reads: ["data/companies.json", "data/companies-failed.json"],
      writes: ["data/companies.json", "data/companies-failed.json"],
      command: "bun scripts/enrich-failed.js",
      knownIssues: [
        "Current companies-failed.json is empty, so a run now should be a no-op.",
        "Relies on large hand-maintained maps for public/private stage and HQ normalization.",
      ],
    },
    {
      filename: "find-careers-urls.js",
      purpose: "Refines careers-report.json and companies.json for a fixed set of difficult careers URL overrides.",
      companies: objectTopLevelKeys(sources["find-careers-urls.js"], "CAREERS_URL_OVERRIDES"),
      methods: ["fetch", "cheerio", "html_link_analysis"],
      reads: ["data/companies.json", "data/careers-report.json"],
      writes: ["data/companies.json", "data/careers-report.json"],
      command: "bun scripts/find-careers-urls.js",
      knownIssues: [
        "Only covers companies present in CAREERS_URL_OVERRIDES.",
        "Updates careersUrl only for resolved override targets.",
      ],
    },
    {
      filename: "fix-failed.js",
      purpose: "Sanitizes failed company records and optionally retries live enrichment for failed companies.",
      companies: failedCompanies.map((company) => company.id || company.partial?.id).filter(Boolean),
      methods: ["metadata_cleanup", "optional_wikidata_api"],
      reads: ["data/companies.json", "data/companies-failed.json"],
      writes: ["data/companies.json", "data/companies-failed.json"],
      command: "bun scripts/fix-failed.js OR bun scripts/fix-failed.js --retry-live",
      knownIssues: [
        "Default mode does cleanup only; live re-query requires --retry-live.",
        "Current failed-company input is empty.",
      ],
    },
    {
      filename: "fix-logos.js",
      purpose: "Normalizes company logos to the local /api/logo?domain=... proxy convention.",
      companies: allCompanyIds,
      methods: ["metadata_cleanup"],
      reads: ["data/companies.json", "data/companies-failed.json"],
      writes: ["data/companies.json", "data/companies-failed.json"],
      command: "bun scripts/fix-logos.js",
      knownIssues: [],
    },
    {
      filename: "fix-undercounting.js",
      purpose: "Repairs known undercounted companies with API pagination, static fetches, and Playwright pagination fallbacks.",
      companies: objectTopLevelKeys(sources["fix-undercounting.js"], "UNDERCOUNT_TARGETS"),
      methods: ["greenhouse_api", "workday_api", "amazon_search_json", "comeet_api", "radancy_api", "eightfold_api", "cheerio", "playwright"],
      reads: ["data/companies.json", "data/jobs.json", "data/scrape-report.json"],
      writes: ["data/companies.json", "data/jobs.json", "data/scrape-report.json"],
      command: "bun scripts/fix-undercounting.js",
      knownIssues: [
        "Append-only merge adds newly discovered jobs but does not replace stale existing company jobs.",
        "Supports COMPANY_IDS and DRY_RUN environment filters, so scrape-report history may contain partial runs.",
      ],
      estimatedJobs: jobsMetric(undercountReport),
    },
    {
      filename: "investigate-other.js",
      purpose: "Uses Playwright to inspect hard or unknown careers sites and recommend a scraping approach.",
      companies: stringArrayValues(sources["investigate-other.js"], "OTHER_COMPANIES"),
      methods: ["playwright", "network_request_capture", "ats_signal_detection"],
      reads: ["data/careers-report.json"],
      writes: ["data/investigation-report.json"],
      command: "bun scripts/investigate-other.js",
      knownIssues: [
        "The hard-coded OTHER_COMPANIES list is smaller than the current careers-report other bucket.",
        "Produces investigation metadata only; it does not add jobs.",
      ],
    },
    {
      filename: "scrape-investigation-easy.js",
      purpose: "Scrapes the easy investigation follow-up targets using direct ATS/custom APIs plus limited HTML/Playwright fallbacks.",
      companies: objectArrayIds(sources["scrape-investigation-easy.js"], "TARGETS"),
      methods: ["ashby_api", "greenhouse_api", "lever_api", "workday_api", "teamtailor_json", "custom_api", "cheerio", "playwright"],
      reads: ["data/companies.json", "data/jobs.json", "data/scrape-report.json"],
      writes: ["data/companies.json", "data/jobs.json", "data/scrape-report.json"],
      command: "bun scripts/scrape-investigation-easy.js",
      knownIssues: [
        "Supports COMPANY_IDS filtering, so scrape-report history includes partial reruns after the full run.",
        "Mixes many site-specific endpoints and fallbacks; individual targets can fail independently.",
      ],
      estimatedJobs: jobsMetric(investigationEasyReport),
    },
    {
      filename: "scrape-investigation-medium.js",
      purpose: "Scrapes medium investigation follow-up targets with API-first strategies and Playwright rendered fallbacks.",
      companies: objectArrayIds(sources["scrape-investigation-medium.js"], "TARGETS"),
      methods: ["greenhouse_api", "phenom_api", "workday_api", "playwright"],
      reads: ["data/companies.json", "data/jobs.json", "data/scrape-report.json"],
      writes: ["data/companies.json", "data/jobs.json", "data/scrape-report.json"],
      command: "bun scripts/scrape-investigation-medium.js",
      knownIssues: [
        "Uses source=custom on job records but source=investigation_medium in scrape-report, so report source is needed for attribution.",
        "Updates successful companies with ats set to custom regardless of the specific API fallback.",
      ],
      estimatedJobs: jobsMetric(investigationMediumReport),
    },
    {
      filename: "scrape-ats-apis.js",
      purpose: "Scrapes Greenhouse, Ashby, and Lever jobs for careers-report ATS/embed targets.",
      companies: idsByStructures(careersReport, ["greenhouse_embed", "ashby_embed", "lever_embed", "redirect_to_ats"]),
      methods: ["greenhouse_api", "ashby_api", "lever_api", "ashby_embedded_json"],
      reads: ["data/companies.json", "data/careers-report.json", "data/jobs.json", "data/scrape-report.json"],
      writes: ["data/companies.json", "data/jobs.json", "data/scrape-report.json"],
      command: "bun scripts/scrape-ats-apis.js",
      knownIssues: [
        "Only supports Greenhouse, Ashby, and Lever.",
        "Some slug fixes are hard-coded in ATS_SLUG_OVERRIDES.",
      ],
      estimatedJobs: jobsMetric(atsApiReport),
    },
    {
      filename: "scrape-blocked.js",
      purpose: "Recovers jobs for blocked companies with ATS-first attempts, Workday fallbacks, and Playwright browser scraping.",
      companies: stringArrayValues(sources["scrape-blocked.js"], "BLOCKED_COMPANIES"),
      methods: ["greenhouse_api", "ashby_api", "lever_api", "workday_api", "playwright"],
      reads: ["data/companies.json", "data/careers-report.json", "data/jobs.json", "data/scrape-report.json"],
      writes: ["data/companies.json", "data/jobs.json", "data/scrape-report.json"],
      command: "bun scripts/scrape-blocked.js OR bun scripts/scrape-blocked.js --retry-failed",
      knownIssues: [
        "Some companies remain blocked even with Playwright.",
        "Overlaps scrape-hard.js for Bloomberg, Oracle, American Airlines, and Tesla.",
        "--retry-failed only reruns companies with no jobs, plus configured undercount retry companies.",
      ],
      estimatedJobs: jobsMetric(blockedReport),
    },
    {
      filename: "scrape-custom-list.js",
      purpose: "Static Cheerio scraper for careers-report custom_list companies.",
      companies: idsByStructure(careersReport, "custom_list"),
      methods: ["fetch", "cheerio", "static_html"],
      reads: ["data/companies.json", "data/careers-report.json", "data/jobs.json"],
      writes: ["data/companies.json", "data/jobs.json", "data/scrape-report.json"],
      command: "bun scripts/scrape-custom-list.js",
      knownIssues: [
        "Writes data/scrape-report.json directly instead of appending to history.",
        "Cannot handle JavaScript-rendered listings; later Playwright scripts cover many failures.",
      ],
      estimatedJobs: jobsMetric(customListReport),
    },
    {
      filename: "scrape-faang.js",
      purpose: "Custom high-volume scrapers for Apple, Microsoft, Google, and Uber.",
      companies: objectArrayIds(sources["scrape-faang.js"], "TARGETS"),
      methods: ["apple_cheerio", "microsoft_legacy_api", "microsoft_eightfold_api", "google_playwright", "uber_greenhouse_api", "uber_browser_api", "playwright"],
      reads: ["data/companies.json", "data/jobs.json", "data/scrape-report.json"],
      writes: ["data/companies.json", "data/jobs.json", "data/scrape-report.json"],
      command: "bun scripts/scrape-faang.js",
      knownIssues: [
        "Meta and Nike are explicitly left in CUSTOM_SCRAPER_TODO and are not scraped by this script.",
        "Uses source=custom, so report type faang_custom is needed to disambiguate from scrape-hard.js.",
      ],
      estimatedJobs: jobsMetric(faangReport),
    },
    {
      filename: "scrape-hard.js",
      purpose: "Hard-targeted recovery scraper for Bloomberg, Oracle, American Airlines, and Tesla.",
      companies: stringArrayValues(sources["scrape-hard.js"], "TARGET_COMPANIES"),
      methods: ["greenhouse_api", "workday_api", "oracle_hcm_api", "playwright"],
      reads: ["data/companies.json", "data/jobs.json", "data/scrape-report.json"],
      writes: ["data/companies.json", "data/jobs.json", "data/scrape-report.json"],
      command: "bun scripts/scrape-hard.js",
      knownIssues: [
        "Overlaps scrape-blocked.js for the same company set.",
        "Current scrape-report history shows very low yield for the latest hard_targeted run.",
      ],
      estimatedJobs: jobsMetric(hardReport),
    },
    {
      filename: "scrape-icims.js",
      purpose: "Scrapes iCIMS companies via iCIMS API, Jibe API, and hosted HTML fallbacks.",
      companies: idsByStructure(careersReport, "icims"),
      methods: ["icims_api", "jibe_api", "cheerio", "hosted_html"],
      reads: ["data/companies.json", "data/careers-report.json", "data/jobs.json", "data/scrape-report.json"],
      writes: ["data/companies.json", "data/jobs.json", "data/scrape-report.json"],
      command: "bun scripts/scrape-icims.js",
      knownIssues: [
        "iCIMS API can require auth; the script falls back to Jibe API or hosted HTML.",
        "Current reports show Costco failing while other iCIMS targets succeed.",
      ],
      estimatedJobs: jobsMetric(icimsReport),
    },
    {
      filename: "scrape-js-rendered.js",
      purpose: "Playwright scraper for the original fixed JavaScript-rendered company set.",
      companies: stringArrayValues(sources["scrape-js-rendered.js"], "TARGET_COMPANY_IDS"),
      methods: ["playwright", "workday_api", "greenhouse_page", "custom_dom"],
      reads: ["data/companies.json", "data/careers-report.json", "data/jobs.json", "data/scrape-report.json"],
      writes: ["data/companies.json", "data/jobs.json", "data/scrape-report.json"],
      command: "bun scripts/scrape-js-rendered.js",
      knownIssues: [
        "Hard-coded to 8 target IDs even though the current careers-report js_rendered bucket has more companies.",
        "Throws if any target ID is missing from careers-report.json.",
      ],
      estimatedJobs: jobsMetric(jsRenderedReport),
    },
    {
      filename: "scrape-playwright-extended.js",
      purpose: "Concurrent Playwright scraper for failed custom_list companies and newer js_rendered companies.",
      companies: playwrightExtendedTargets(careersReport, scrapeReports),
      methods: ["playwright", "custom_dom", "network_capture"],
      reads: ["data/companies.json", "data/careers-report.json", "data/jobs.json", "data/scrape-report.json", "data/scrape-playwright-extended-progress.json"],
      writes: ["data/companies.json", "data/jobs.json", "data/scrape-report.json", "data/scrape-playwright-extended-progress.json"],
      command: "bun scripts/scrape-playwright-extended.js",
      knownIssues: [
        "Target set depends on prior scrape-report failures and successful playwright_extended runs.",
        "Supports COMPANY_IDS, DRY_RUN, RESUME/FRESH, RETRY_FAILED, RERUN_DONE, CONCURRENCY, and DEBUG_COMPANIES, so reports may be partial.",
      ],
      estimatedJobs: jobsMetric(playwrightExtendedReport),
    },
    {
      filename: "scrape-smartrecruiters.js",
      purpose: "Scrapes SmartRecruiters postings API for SmartRecruiters careers-report companies.",
      companies: idsByStructure(careersReport, "smartrecruiters"),
      methods: ["smartrecruiters_api"],
      reads: ["data/companies.json", "data/careers-report.json", "data/jobs.json", "data/scrape-report.json"],
      writes: ["data/companies.json", "data/jobs.json", "data/scrape-report.json"],
      command: "bun scripts/scrape-smartrecruiters.js",
      knownIssues: [
        "Report history contains repeated SmartRecruiters runs for the same two companies.",
      ],
      estimatedJobs: jobsMetric(smartRecruitersReport),
    },
    {
      filename: "scrape-targeted.js",
      purpose: "Targeted repair scraper for known bad URLs, HTTP/2 failures, and zero-job companies.",
      companies: objectTopLevelKeys(sources["scrape-targeted.js"], "TARGETED_COMPANIES"),
      methods: ["greenhouse_api", "ashby_api", "workday_api", "custom_api", "static_html", "playwright"],
      reads: ["data/companies.json", "data/jobs.json", "data/scrape-report.json"],
      writes: ["data/companies.json", "data/jobs.json", "data/scrape-report.json"],
      command: "bun scripts/scrape-targeted.js",
      knownIssues: [
        "Hard-coded target list; supports COMPANY_IDS filtering, so scrape-report history may include subset reruns.",
        "Some targets overlap with fix-undercounting.js and scrape-playwright-extended.js.",
      ],
      estimatedJobs: jobsMetric(targetedReport),
    },
    {
      filename: "scrape-workday.js",
      purpose: "Hits Workday CXS POST API for the hard-coded Workday company map.",
      companies: objectTopLevelKeys(sources["scrape-workday.js"], "WORKDAY_COMPANIES"),
      methods: ["workday_api"],
      reads: ["data/companies.json", "data/jobs.json", "data/scrape-report.json"],
      writes: ["data/companies.json", "data/jobs.json", "data/scrape-report.json"],
      command: "bun scripts/scrape-workday.js OR bun scripts/scrape-workday.js --retry-failed",
      knownIssues: [
        "Hard-coded map covers fewer companies than the current careers-report workday bucket.",
        "MAX_JOBS_PER_COMPANY caps each company at 2000 jobs.",
        "--retry-failed mode produced a separate later report and can change the apparent job estimate.",
      ],
      estimatedJobs: jobsMetric(workdayFullReport),
    },
    {
      filename: "sweep-empty-ats.js",
      purpose: "Sweeps companies with zero current jobs across generated and overridden Greenhouse, Ashby, and Lever slugs.",
      companies: currentEmptyCompanyIds,
      methods: ["greenhouse_api", "ashby_api", "lever_api"],
      reads: ["data/companies.json", "data/jobs.json", "data/scrape-report.json"],
      writes: ["data/companies.json", "data/jobs.json", "data/scrape-report.json"],
      command: "bun scripts/sweep-empty-ats.js",
      knownIssues: [
        "Target set changes with the current contents of data/jobs.json.",
        "Generated slug guesses can miss companies or hit wrong/empty boards; overrides handle known cases.",
      ],
      estimatedJobs: jobsMetric(emptySweepReport),
    },
  ].map(scriptEntry).sort((a, b) => a.filename.localeCompare(b.filename));

  const defined = new Set(definitions.map((script) => script.filename));
  const missing = scriptFiles.filter((filename) => !defined.has(filename));
  if (missing.length > 0) {
    throw new Error(`Missing audit definitions for scripts: ${missing.join(", ")}`);
  }

  const coveredCompanies = new Set(definitions.flatMap((script) => script.companies));
  const audit = {
    generatedAt: new Date().toISOString(),
    totalScripts: definitions.length,
    totalCompaniesCovered: coveredCompanies.size,
    scripts: definitions,
    refreshPlan: buildRefreshPlan(),
  };

  await writeFile(dataPath("scraping-audit.json"), `${JSON.stringify(audit, null, 2)}\n`);
  console.log(`Wrote data/scraping-audit.json for ${audit.totalScripts} scripts covering ${audit.totalCompaniesCovered} unique companies.`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
