import { readFile, writeFile } from "node:fs/promises";

const FILES = [
  { path: "data/companies.json", nestedKey: null },
  { path: "data/companies-failed.json", nestedKey: "partial" },
];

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

function updateCompanyLogo(company) {
  if (!company || typeof company !== "object") return 0;

  const domain = domainFromWebsite(company.website);
  const nextLogo = logoForWebsite(company.website);
  if (!nextLogo || !domain) return 0;

  const changed = company.logo !== nextLogo || company.logoDomain !== domain;
  company.logo = nextLogo;
  company.logoDomain = domain;
  return changed ? 1 : 0;
}

async function updateFile({ path, nestedKey }) {
  const records = JSON.parse(await readFile(path, "utf8"));
  let updated = 0;

  for (const record of records) {
    updated += updateCompanyLogo(record);
    if (nestedKey) updated += updateCompanyLogo(record?.[nestedKey]);
  }

  await writeFile(path, `${JSON.stringify(records, null, 2)}\n`);
  console.log(`${path}: standardized ${updated} logos`);
  return updated;
}

let total = 0;
for (const file of FILES) total += await updateFile(file);
console.log(`Total logos standardized: ${total}`);
