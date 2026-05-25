import { readFile, writeFile } from "node:fs/promises";
import { companies as COMPANY_ORDER, enrichCompany, failedRecord } from "./enrich-companies.js";

const COMPANIES_PATH = "data/companies.json";
const FAILED_PATH = "data/companies-failed.json";
const RETRY_LIVE = process.argv.includes("--retry-live");
const REJECTED_WIKIDATA_IDS = new Set([
  "Q613883", // Mercury automobile brand, not Mercury fintech.
  "Q2478616", // Retooling concept, not Retool the developer-tools company.
  "Q120599684", // SpaceXAI, not standalone xAI.
]);

function domainFromWebsite(website) {
  if (!website) return null;

  let text = String(website).trim();
  if (!text) return null;
  if (!/^https?:\/\//i.test(text)) text = `https://${text}`;

  try {
    return new URL(text).hostname.replace(/^www\./i, "").toLowerCase() || null;
  } catch {
    return null;
  }
}

function logoForWebsite(website) {
  const domain = domainFromWebsite(website);
  return domain ? `/api/logo?domain=${encodeURIComponent(domain)}` : null;
}

function withLocalProxyLogo(company) {
  if (!company || typeof company !== "object") return company;
  const domain = domainFromWebsite(company.website);
  const logo = logoForWebsite(company.website);
  return logo ? { ...company, logo, logoDomain: domain } : company;
}

function withLocalProxyFailedLogo(item) {
  if (!item?.partial) return item;
  return { ...item, partial: withLocalProxyLogo(item.partial) };
}

function byOriginalOrder(a, b) {
  const ai = COMPANY_ORDER.indexOf(a.name);
  const bi = COMPANY_ORDER.indexOf(b.name);
  return (ai === -1 ? Number.MAX_SAFE_INTEGER : ai) - (bi === -1 ? Number.MAX_SAFE_INTEGER : bi);
}

async function readJson(path) {
  return JSON.parse(await readFile(path, "utf8"));
}

function emptyPartial(name, sector, reason = "private") {
  return {
    id: name.toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, ""),
    name,
    logo: null,
    website: null,
    hq: null,
    founded: null,
    size: null,
    description: null,
    stage: reason,
    domains: [sector || "Technology"],
    sector: sector || "Technology",
    careersUrl: null,
    ats: null,
    atsSlug: null,
  };
}

function isUnverifiedFailedItem(item) {
  return (
    item.reason === "not found" ||
    !item.wikidataId ||
    REJECTED_WIKIDATA_IDS.has(item.wikidataId)
  );
}

function sanitizeFailedItem(item) {
  if (!isUnverifiedFailedItem(item)) return item;
  const sector = item.partial?.sector || item.partial?.domains?.[0] || "Technology";
  const missing = item.missing?.length ? item.missing : ["website", "logo", "hq", "founded", "size", "description"];
  return {
    name: item.name,
    reason: item.reason === "incomplete" ? "unverified match" : item.reason,
    missing,
    wikidataId: null,
    wikidataLabel: null,
    partial: emptyPartial(item.name, sector),
  };
}

async function cleanupOnly(existingCompanies, failedCompanies) {
  const failedNames = new Set(failedCompanies.map((item) => item.name));
  const retainedCompanies = existingCompanies
    .filter((company) => !failedNames.has(company.name))
    .map(withLocalProxyLogo);
  const sanitizedFailed = failedCompanies
    .map(sanitizeFailedItem)
    .map(withLocalProxyFailedLogo)
    .sort(byOriginalOrder);
  retainedCompanies.sort(byOriginalOrder);

  await writeFile(COMPANIES_PATH, `${JSON.stringify(retainedCompanies, null, 2)}\n`);
  await writeFile(FAILED_PATH, `${JSON.stringify(sanitizedFailed, null, 2)}\n`);

  console.log(`Before: ${existingCompanies.length} in companies.json, ${failedCompanies.length} failed/incomplete.`);
  console.log(`After: ${retainedCompanies.length} complete in companies.json, ${sanitizedFailed.length} failed/incomplete.`);
  console.log("Live retry skipped. Run with --retry-live to re-query Wikidata/Wikipedia.");
}

async function main() {
  const existingCompanies = await readJson(COMPANIES_PATH);
  const failedCompanies = await readJson(FAILED_PATH);

  if (!RETRY_LIVE) {
    await cleanupOnly(existingCompanies, failedCompanies);
    return;
  }

  const failedNames = new Set(failedCompanies.map((item) => item.name));
  const retainedCompanies = existingCompanies
    .filter((company) => !failedNames.has(company.name))
    .map(withLocalProxyLogo);
  const remainingFailed = [];
  const resolved = [];

  console.log(`Before: ${existingCompanies.length} in companies.json, ${failedCompanies.length} failed/incomplete.`);
  console.log(`Removing ${existingCompanies.length - retainedCompanies.length} failed/incomplete records from companies.json before retrying.`);

  for (const failed of failedCompanies) {
    const name = failed.name;
    try {
      const result = await enrichCompany(name);
      if (result.found && result.missing.length === 0) {
        resolved.push(result.company);
        console.log(`✓ ${name}`);
      } else {
        remainingFailed.push(failedRecord(name, result, result.found ? "incomplete" : "not found"));
        console.log(`✗ ${name} (${result.found ? `missing ${result.missing.join(", ")}` : "not found"})`);
      }
    } catch (err) {
      remainingFailed.push(failedRecord(name, null, err?.message || "unexpected error"));
      console.log(`✗ ${name} (${err?.message || "failed"})`);
    }
  }

  const mergedById = new Map();
  for (const company of [...retainedCompanies, ...resolved.map(withLocalProxyLogo)]) mergedById.set(company.id, company);
  const mergedCompanies = [...mergedById.values()].sort(byOriginalOrder);
  const normalizedFailed = remainingFailed
    .map(withLocalProxyFailedLogo)
    .sort(byOriginalOrder);

  await writeFile(COMPANIES_PATH, `${JSON.stringify(mergedCompanies, null, 2)}\n`);
  await writeFile(FAILED_PATH, `${JSON.stringify(normalizedFailed, null, 2)}\n`);

  console.log("");
  console.log(`After: ${mergedCompanies.length} complete in companies.json, ${normalizedFailed.length} failed/incomplete.`);
  console.log(`Resolved this run: ${resolved.length}`);
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
