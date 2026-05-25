import { mkdir, writeFile } from "node:fs/promises";

export const companies = [
  // AI/ML
  "Anthropic", "OpenAI", "xAI", "Mistral", "Cohere", "Perplexity", "ElevenLabs", "Runway", "Cursor", "Cognition", "Harvey", "Glean", "Hebbia",

  // Developer Tools
  "Vercel", "Supabase", "Linear", "Figma", "Retool", "Postman", "Datadog", "MongoDB", "Cloudflare", "Stripe", "Temporal", "PlanetScale",

  // Fintech
  "Ramp", "Brex", "Plaid", "Robinhood", "Chime", "Carta", "Rippling", "Deel", "Mercury",

  // Traditional Finance
  "Goldman Sachs", "JPMorgan", "Morgan Stanley", "Wells Fargo", "Bank of America", "Citi", "Capital One", "American Express", "Visa", "Mastercard", "PayPal", "Citadel", "Jane Street", "Two Sigma", "D.E. Shaw", "Bloomberg",

  // Big Tech
  "Google", "Meta", "Apple", "Microsoft", "Amazon", "Netflix", "Spotify", "Nvidia", "Salesforce", "Palantir", "IBM", "Oracle", "Intel", "Qualcomm", "Adobe",

  // Consulting
  "McKinsey", "BCG", "Bain", "Deloitte", "Accenture", "Booz Allen Hamilton",

  // Airlines
  "Delta Air Lines", "United Airlines", "American Airlines", "Southwest Airlines", "JetBlue",

  // Telecom
  "Verizon", "AT&T", "T-Mobile", "Comcast",

  // Retail/E-commerce
  "Walmart", "Target", "Best Buy", "Home Depot", "Lowes", "Costco", "Nike", "Gap", "Wayfair", "Etsy", "eBay", "Shopify",

  // Food/Restaurant
  "Chipotle", "Chick-fil-A", "McDonald's", "Starbucks", "Sweetgreen", "Toast",

  // Pharmacy
  "CVS Health", "Walgreens", "Rite Aid",

  // Delivery/Logistics
  "DoorDash", "Instacart", "Uber", "Lyft", "FedEx", "UPS", "Flexport", "Convoy", "Motive",

  // Gaming
  "Riot Games", "Epic Games", "Roblox", "Unity", "Electronic Arts", "Activision Blizzard", "Niantic",

  // Defense
  "Northrop Grumman", "Lockheed Martin", "Raytheon", "Boeing", "L3Harris", "MITRE", "Anduril",

  // Consumer Apps
  "TikTok", "Snapchat", "Pinterest", "Reddit", "Duolingo", "Bumble", "Match Group", "Calm", "Headspace", "Strava", "AllTrails", "SoundCloud", "Whatnot", "StockX", "GOAT", "Fanatics",

  // Platforms/Websites
  "Airbnb", "Booking.com", "Expedia", "Zillow", "Redfin", "Yelp", "Squarespace", "Wix", "Webflow", "Tripadvisor",

  // Software/SaaS
  "Canva", "Miro", "Loom", "Airtable", "Asana", "Monday.com", "HubSpot", "Zendesk", "Twilio", "Okta", "CrowdStrike", "PagerDuty", "Atlassian", "JetBrains", "Framer",

  // Media/Entertainment
  "New York Times", "The Athletic", "Vox Media", "Disney", "Warner Bros", "Paramount", "Universal", "ESPN",

  // Sports Tech
  "Genius Sports", "Stats Perform", "DraftKings", "FanDuel",

  // Healthcare/Health Tech
  "Epic Systems", "Veeva Systems", "Doximity", "Hims & Hers", "Ro", "Oscar Health", "Devoted Health", "Noom", "Whoop", "Oura",

  // Pharma/Biotech
  "Pfizer", "Johnson & Johnson", "Moderna", "AstraZeneca", "Merck", "Abbott", "Medtronic", "Illumina", "Genentech",

  // Insurance
  "Lemonade", "Allstate", "State Farm", "Progressive", "Geico",

  // Transportation/Automotive
  "Waymo", "Rivian", "Tesla", "Ford", "General Motors", "Toyota Research Institute",

  // Cloud/Infrastructure
  "Snowflake", "Databricks", "HashiCorp", "Grafana",

  // Cybersecurity
  "Palo Alto Networks", "SentinelOne", "Wiz",

  // Edtech
  "Coursera", "Chegg", "Khan Academy", "Quizlet",

  // Climate/Energy
  "Commonwealth Fusion Systems", "Arcadia",

  // Space
  "SpaceX", "Rocket Lab", "Planet Labs",
];

const INDUSTRY_TO_SECTOR = {
  "artificial intelligence": "AI/ML",
  "machine learning": "AI/ML",
  "generative artificial intelligence": "AI/ML",
  "software": "Software/SaaS",
  "software industry": "Software/SaaS",
  "software development": "Developer Tools",
  "cloud computing": "Cloud/Infrastructure",
  "data infrastructure": "Cloud/Infrastructure",
  "cybersecurity": "Cybersecurity",
  "computer security": "Cybersecurity",
  "financial technology": "Fintech",
  "finance": "Traditional Finance",
  "financial services": "Traditional Finance",
  "banking": "Traditional Finance",
  "investment banking": "Traditional Finance",
  "retail": "Retail/E-commerce",
  "e-commerce": "Retail/E-commerce",
  "electronic commerce": "Retail/E-commerce",
  "restaurant": "Food/Restaurant",
  "fast food": "Food/Restaurant",
  "health care": "Healthcare/Health Tech",
  "healthcare": "Healthcare/Health Tech",
  "biotechnology": "Pharma/Biotech",
  "pharmaceutical industry": "Pharma/Biotech",
  "insurance": "Insurance",
  "video game industry": "Gaming",
  "video games": "Gaming",
  "media": "Media/Entertainment",
  "mass media": "Media/Entertainment",
  "entertainment": "Media/Entertainment",
  "aerospace": "Defense",
  "defense industry": "Defense",
  "telecommunications": "Telecom",
  "airline": "Airlines",
  "automotive industry": "Transportation/Automotive",
  "transportation": "Transportation/Automotive",
  "logistics": "Delivery/Logistics",
  "education": "Edtech",
  "educational technology": "Edtech",
  "energy": "Climate/Energy",
  "renewable energy": "Climate/Energy",
  "space": "Space",
  "spaceflight": "Space",
  "consulting": "Consulting",
  "management consulting": "Consulting",
  "sports betting": "Sports Tech",
  "sports analytics": "Sports Tech",
};

const SECTOR_OVERRIDES = {
  "Anthropic": "AI/ML", "OpenAI": "AI/ML", "xAI": "AI/ML", "Mistral": "AI/ML", "Cohere": "AI/ML", "Perplexity": "AI/ML", "ElevenLabs": "AI/ML", "Runway": "AI/ML", "Cursor": "AI/ML", "Cognition": "AI/ML", "Harvey": "AI/ML", "Glean": "AI/ML", "Hebbia": "AI/ML",
  "Vercel": "Developer Tools", "Supabase": "Developer Tools", "Linear": "Developer Tools", "Figma": "Developer Tools", "Retool": "Developer Tools", "Postman": "Developer Tools", "Datadog": "Developer Tools", "MongoDB": "Developer Tools", "Cloudflare": "Developer Tools", "Stripe": "Fintech", "Temporal": "Developer Tools", "PlanetScale": "Developer Tools",
  "Ramp": "Fintech", "Brex": "Fintech", "Plaid": "Fintech", "Robinhood": "Fintech", "Chime": "Fintech", "Carta": "Fintech", "Rippling": "Software/SaaS", "Deel": "Software/SaaS", "Mercury": "Fintech",
  "Goldman Sachs": "Traditional Finance", "JPMorgan": "Traditional Finance", "Morgan Stanley": "Traditional Finance", "Wells Fargo": "Traditional Finance", "Bank of America": "Traditional Finance", "Citi": "Traditional Finance", "Capital One": "Traditional Finance", "American Express": "Traditional Finance", "Visa": "Fintech", "Mastercard": "Fintech", "PayPal": "Fintech", "Citadel": "Traditional Finance", "Jane Street": "Traditional Finance", "Two Sigma": "Traditional Finance", "D.E. Shaw": "Traditional Finance", "Bloomberg": "Traditional Finance",
  "Google": "Big Tech", "Meta": "Big Tech", "Apple": "Big Tech", "Microsoft": "Big Tech", "Amazon": "Big Tech", "Netflix": "Media/Entertainment", "Spotify": "Media/Entertainment", "Nvidia": "Big Tech", "Salesforce": "Software/SaaS", "Palantir": "Software/SaaS", "IBM": "Big Tech", "Oracle": "Big Tech", "Intel": "Big Tech", "Qualcomm": "Big Tech", "Adobe": "Software/SaaS",
  "McKinsey": "Consulting", "BCG": "Consulting", "Bain": "Consulting", "Deloitte": "Consulting", "Accenture": "Consulting", "Booz Allen Hamilton": "Consulting",
  "Delta Air Lines": "Airlines", "United Airlines": "Airlines", "American Airlines": "Airlines", "Southwest Airlines": "Airlines", "JetBlue": "Airlines",
  "Verizon": "Telecom", "AT&T": "Telecom", "T-Mobile": "Telecom", "Comcast": "Telecom",
  "Walmart": "Retail/E-commerce", "Target": "Retail/E-commerce", "Best Buy": "Retail/E-commerce", "Home Depot": "Retail/E-commerce", "Lowes": "Retail/E-commerce", "Costco": "Retail/E-commerce", "Nike": "Retail/E-commerce", "Gap": "Retail/E-commerce", "Wayfair": "Retail/E-commerce", "Etsy": "Retail/E-commerce", "eBay": "Retail/E-commerce", "Shopify": "Retail/E-commerce",
  "Chipotle": "Food/Restaurant", "Chick-fil-A": "Food/Restaurant", "McDonald's": "Food/Restaurant", "Starbucks": "Food/Restaurant", "Sweetgreen": "Food/Restaurant", "Toast": "Software/SaaS",
  "CVS Health": "Healthcare/Health Tech", "Walgreens": "Pharmacy", "Rite Aid": "Pharmacy",
  "DoorDash": "Delivery/Logistics", "Instacart": "Delivery/Logistics", "Uber": "Delivery/Logistics", "Lyft": "Delivery/Logistics", "FedEx": "Delivery/Logistics", "UPS": "Delivery/Logistics", "Flexport": "Delivery/Logistics", "Convoy": "Delivery/Logistics", "Motive": "Delivery/Logistics",
  "Riot Games": "Gaming", "Epic Games": "Gaming", "Roblox": "Gaming", "Unity": "Gaming", "Electronic Arts": "Gaming", "Activision Blizzard": "Gaming", "Niantic": "Gaming",
  "Northrop Grumman": "Defense", "Lockheed Martin": "Defense", "Raytheon": "Defense", "Boeing": "Defense", "L3Harris": "Defense", "MITRE": "Defense", "Anduril": "Defense",
  "TikTok": "Consumer Apps", "Snapchat": "Consumer Apps", "Pinterest": "Consumer Apps", "Reddit": "Consumer Apps", "Duolingo": "Edtech", "Bumble": "Consumer Apps", "Match Group": "Consumer Apps", "Calm": "Consumer Apps", "Headspace": "Consumer Apps", "Strava": "Consumer Apps", "AllTrails": "Consumer Apps", "SoundCloud": "Media/Entertainment", "Whatnot": "Retail/E-commerce", "StockX": "Retail/E-commerce", "GOAT": "Retail/E-commerce", "Fanatics": "Retail/E-commerce",
  "Airbnb": "Platforms/Websites", "Booking.com": "Platforms/Websites", "Expedia": "Platforms/Websites", "Zillow": "Platforms/Websites", "Redfin": "Platforms/Websites", "Yelp": "Platforms/Websites", "Squarespace": "Platforms/Websites", "Wix": "Platforms/Websites", "Webflow": "Developer Tools", "Tripadvisor": "Platforms/Websites",
  "Canva": "Software/SaaS", "Miro": "Software/SaaS", "Loom": "Software/SaaS", "Airtable": "Software/SaaS", "Asana": "Software/SaaS", "Monday.com": "Software/SaaS", "HubSpot": "Software/SaaS", "Zendesk": "Software/SaaS", "Twilio": "Software/SaaS", "Okta": "Cybersecurity", "CrowdStrike": "Cybersecurity", "PagerDuty": "Software/SaaS", "Atlassian": "Software/SaaS", "JetBrains": "Developer Tools", "Framer": "Developer Tools",
  "New York Times": "Media/Entertainment", "The Athletic": "Media/Entertainment", "Vox Media": "Media/Entertainment", "Disney": "Media/Entertainment", "Warner Bros": "Media/Entertainment", "Paramount": "Media/Entertainment", "Universal": "Media/Entertainment", "ESPN": "Media/Entertainment",
  "Genius Sports": "Sports Tech", "Stats Perform": "Sports Tech", "DraftKings": "Sports Tech", "FanDuel": "Sports Tech",
  "Epic Systems": "Healthcare/Health Tech", "Veeva Systems": "Healthcare/Health Tech", "Doximity": "Healthcare/Health Tech", "Hims & Hers": "Healthcare/Health Tech", "Ro": "Healthcare/Health Tech", "Oscar Health": "Healthcare/Health Tech", "Devoted Health": "Healthcare/Health Tech", "Noom": "Healthcare/Health Tech", "Whoop": "Healthcare/Health Tech", "Oura": "Healthcare/Health Tech",
  "Pfizer": "Pharma/Biotech", "Johnson & Johnson": "Pharma/Biotech", "Moderna": "Pharma/Biotech", "AstraZeneca": "Pharma/Biotech", "Merck": "Pharma/Biotech", "Abbott": "Healthcare/Health Tech", "Medtronic": "Healthcare/Health Tech", "Illumina": "Pharma/Biotech", "Genentech": "Pharma/Biotech",
  "Lemonade": "Insurance", "Allstate": "Insurance", "State Farm": "Insurance", "Progressive": "Insurance", "Geico": "Insurance",
  "Waymo": "Transportation/Automotive", "Rivian": "Transportation/Automotive", "Tesla": "Transportation/Automotive", "Ford": "Transportation/Automotive", "General Motors": "Transportation/Automotive", "Toyota Research Institute": "Transportation/Automotive",
  "Snowflake": "Cloud/Infrastructure", "Databricks": "Cloud/Infrastructure", "HashiCorp": "Cloud/Infrastructure", "Grafana": "Cloud/Infrastructure",
  "Palo Alto Networks": "Cybersecurity", "SentinelOne": "Cybersecurity", "Wiz": "Cybersecurity",
  "Coursera": "Edtech", "Chegg": "Edtech", "Khan Academy": "Edtech", "Quizlet": "Edtech",
  "Commonwealth Fusion Systems": "Climate/Energy", "Arcadia": "Climate/Energy",
  "SpaceX": "Space", "Rocket Lab": "Space", "Planet Labs": "Space",
};

const WIKIDATA_OVERRIDES = {
  "BCG": "Q135635",
  "Bain": "Q764850",
  "Cognition": "Q126095776",
  "Harvey": "Q132249659",
  "Mistral": "Q119718658",
  "Whoop": "Q108907426",
};

const WIKIDATA_REJECTS = {
  "Mercury": ["Q613883"],
  "Retool": ["Q2478616"],
};

const BATCH_SIZE = 5;
const BATCH_DELAY_MS = 500;
const FETCH_DELAY_MS = 750;
const MAX_FETCH_RETRIES = 6;
const CURRENT_YEAR = new Date().getFullYear();
const WIKIDATA_ENTITY_URL = "https://www.wikidata.org/w/api.php?action=wbgetentities&props=claims|descriptions|sitelinks|labels&languages=en&sitefilter=enwiki&format=json";
const USER_AGENT = "meerko-company-enricher/1.0 (local seed data script)";

const labelCache = new Map();
let lastFetchAt = 0;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function slugify(value) {
  return String(value)
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function truncate(value, max) {
  const text = String(value || "").replace(/\s+/g, " ").trim();
  if (text.length <= max) return text;
  const cut = text.slice(0, max - 1);
  const lastSpace = cut.lastIndexOf(" ");
  return `${cut.slice(0, lastSpace > 120 ? lastSpace : cut.length).trim()}...`;
}

function getDomain(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    return null;
  }
}

function logoForWebsite(website) {
  const domain = getDomain(website);
  return domain ? `/api/logo?domain=${encodeURIComponent(domain)}` : null;
}

async function throttleFetch() {
  const now = Date.now();
  const wait = Math.max(0, FETCH_DELAY_MS - (now - lastFetchAt));
  if (wait > 0) await sleep(wait);
  lastFetchAt = Date.now();
}

async function fetchJson(url) {
  for (let attempt = 0; attempt <= MAX_FETCH_RETRIES; attempt += 1) {
    await throttleFetch();
    const res = await fetch(url, {
      headers: {
        "Accept": "application/json",
        "User-Agent": USER_AGENT,
      },
    });

    if (res.ok) return res.json();

    if ([429, 500, 502, 503, 504].includes(res.status) && attempt < MAX_FETCH_RETRIES) {
      const retryAfter = Number(res.headers.get("retry-after"));
      const backoff = Number.isFinite(retryAfter)
        ? retryAfter * 1000
        : 1000 * 2 ** attempt;
      await sleep(backoff);
      continue;
    }

    throw new Error(`${res.status} ${res.statusText}`);
  }

  throw new Error("Request failed after retries");
}

function searchTermsFor(name) {
  const terms = [name, `${name} company`];
  const sector = SECTOR_OVERRIDES[name] || "";
  if (sector === "AI/ML") terms.push(`${name} AI`, `${name} artificial intelligence`, `${name} startup`);
  if (["Developer Tools", "Software/SaaS", "Cloud/Infrastructure", "Cybersecurity"].includes(sector)) {
    terms.push(`${name} software`, `${name} technology`, `${name} startup`);
  }
  if (["Fintech", "Traditional Finance"].includes(sector)) terms.push(`${name} fintech`, `${name} financial technology`, `${name} financial services`);
  if (sector === "Consulting") terms.push(`${name} consulting`, `${name} management consulting`);
  if (sector === "Healthcare/Health Tech") terms.push(`${name} healthcare`, `${name} health company`);
  if (sector === "Defense") terms.push(`${name} defense contractor`, `${name} aerospace company`);
  return [...new Set(terms)];
}

async function searchWikidata(name) {
  if (WIKIDATA_OVERRIDES[name]) return { id: WIKIDATA_OVERRIDES[name], label: name, override: true };

  const search = async (term) => {
    const url = `https://www.wikidata.org/w/api.php?action=wbsearchentities&search=${encodeURIComponent(term)}&language=en&type=item&format=json`;
    const json = await fetchJson(url);
    return Array.isArray(json.search) ? json.search : [];
  };

  for (const term of searchTermsFor(name)) {
    const results = await search(term);
    const rejectedIds = new Set(WIKIDATA_REJECTS[name] || []);
    const companyish = results.find((result) => !rejectedIds.has(result.id) && isCompanyishSearchResult(result, name));
    if (companyish) return companyish;
  }
  return null;
}

function isCompanyishSearchResult(result, name) {
  const label = String(result?.label || "").toLowerCase();
  const description = String(result?.description || "").toLowerCase();
  const nameLower = name.toLowerCase();
  const hasName = label === nameLower || label.includes(nameLower) || nameLower.includes(label);
  const hasCompanyWords = /company|corporation|startup|business|software|bank|firm|consulting|airline|manufacturer|retailer|studio|platform|technology|media|restaurant|pharmaceutical|insurance|aerospace|telecommunications|financial|healthcare|cybersecurity/.test(description);
  const hasBadWords = /person|actor|actress|comedian|singer|surname|given name|country|language|state|city|planet|automobile brand|ship|vessel|album|song|disease|vaccine|galaxy|asteroid|star|video game|magazine|airport|railway station|chemical compound|protein-coding gene/.test(description);
  return hasName && hasCompanyWords && !hasBadWords;
}

async function fetchEntity(id) {
  const json = await fetchJson(`${WIKIDATA_ENTITY_URL}&ids=${encodeURIComponent(id)}`);
  return json.entities?.[id] || null;
}

function claimValues(entity, property) {
  const claims = entity?.claims?.[property] || [];
  return claims
    .map((claim) => ({
      value: claim?.mainsnak?.datavalue?.value,
      qualifiers: claim?.qualifiers || {},
    }))
    .filter((claim) => claim.value != null);
}

function entityIds(entity, property) {
  return claimValues(entity, property)
    .map((claim) => claim.value)
    .filter((value) => value?.["entity-type"] === "item" && value?.["numeric-id"])
    .map((value) => `Q${value["numeric-id"]}`);
}

function stringClaims(entity, property) {
  return claimValues(entity, property)
    .map((claim) => claim.value)
    .filter((value) => typeof value === "string")
    .map((value) => value.trim())
    .filter(Boolean);
}

function yearFromTime(value) {
  const match = String(value?.time || "").match(/[+-](\d{1,6})-/);
  return match ? Number(match[1]) : null;
}

function firstFoundedYear(entity) {
  return claimValues(entity, "P571")
    .map((claim) => yearFromTime(claim.value))
    .find((year) => Number.isInteger(year)) || null;
}

function employeeCountFromClaim(claim) {
  const amount = claim?.value?.amount;
  if (amount == null) return null;
  const parsed = Number(String(amount).replace(/^\+/, ""));
  return Number.isFinite(parsed) ? parsed : null;
}

function qualifierYear(claim, property) {
  const values = claim?.qualifiers?.[property] || [];
  for (const value of values) {
    const year = yearFromTime(value?.datavalue?.value);
    if (Number.isInteger(year)) return year;
  }
  return null;
}

function employeeCount(entity) {
  const counts = claimValues(entity, "P1128")
    .map((claim) => ({
      count: employeeCountFromClaim(claim),
      year: qualifierYear(claim, "P585") || qualifierYear(claim, "P580") || 0,
    }))
    .filter((item) => Number.isFinite(item.count));
  if (counts.length === 0) return null;
  counts.sort((a, b) => b.year - a.year || b.count - a.count);
  return counts[0].count;
}

function normalizeSize(count) {
  if (!Number.isFinite(count)) return null;
  if (count <= 50) return "1-50";
  if (count <= 200) return "51-200";
  if (count <= 500) return "201-500";
  if (count <= 1000) return "501-1000";
  if (count <= 5000) return "1001-5000";
  return "5000+";
}

async function resolveLabels(ids) {
  const unique = [...new Set(ids)].filter(Boolean);
  const missing = unique.filter((id) => !labelCache.has(id));
  for (let i = 0; i < missing.length; i += 50) {
    const chunk = missing.slice(i, i + 50);
    const url = `https://www.wikidata.org/w/api.php?action=wbgetentities&ids=${chunk.join("|")}&props=labels&languages=en&format=json`;
    const json = await fetchJson(url);
    for (const id of chunk) {
      labelCache.set(id, json.entities?.[id]?.labels?.en?.value || null);
    }
  }
  return unique.map((id) => labelCache.get(id)).filter(Boolean);
}

async function wikipediaSummary(title, fallbackName) {
  const attempts = [...new Set([title, fallbackName].filter(Boolean))];
  for (const attempt of attempts) {
    try {
      const url = `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(attempt.replace(/ /g, "_"))}`;
      const json = await fetchJson(url);
      if (json?.extract) return truncate(json.extract, 200);
    } catch {
      // Try the next title.
    }
  }
  return null;
}

function sectorsForCompany(name, industryLabels) {
  const sectors = [];
  const override = SECTOR_OVERRIDES[name];
  if (override) sectors.push(override);

  for (const industry of industryLabels) {
    const normalized = industry.toLowerCase();
    for (const [needle, sector] of Object.entries(INDUSTRY_TO_SECTOR)) {
      if (normalized.includes(needle) && !sectors.includes(sector)) sectors.push(sector);
    }
  }

  if (sectors.length === 0) sectors.push("Technology");
  return sectors.slice(0, 4);
}

function inferStage({ founded, stockExchange, ticker }) {
  if (stockExchange || ticker) return "public";
  if (Number.isInteger(founded) && founded >= CURRENT_YEAR - 5) return "startup";
  return "private";
}

export function missingFields(company) {
  const missing = [];
  for (const field of ["website", "logo", "hq", "founded", "size", "description", "sector"]) {
    if (company[field] == null || company[field] === "" || (Array.isArray(company[field]) && company[field].length === 0)) {
      missing.push(field);
    }
  }
  return missing;
}

export function failedRecord(name, result, reason = "incomplete") {
  return {
    name,
    reason,
    missing: result?.missing || ["wikidata", "wikipedia"],
    wikidataId: result?.wikidataId || null,
    wikidataLabel: result?.wikidataLabel || null,
    partial: result?.company || {
      id: slugify(name),
      name,
      logo: null,
      website: null,
      hq: null,
      founded: null,
      size: null,
      description: null,
      stage: "private",
      domains: [SECTOR_OVERRIDES[name] || "Technology"],
      sector: SECTOR_OVERRIDES[name] || "Technology",
      careersUrl: null,
      ats: null,
      atsSlug: null,
    },
  };
}

export async function enrichCompany(name) {
  const searchResult = await searchWikidata(name);
  const entity = searchResult?.id ? await fetchEntity(searchResult.id) : null;

  const website = entity ? stringClaims(entity, "P856")[0] || null : null;
  const domain = website ? getDomain(website) : null;
  const logo = website ? logoForWebsite(website) : null;
  const founded = entity ? firstFoundedYear(entity) : null;
  const count = entity ? employeeCount(entity) : null;
  const size = normalizeSize(count);
  const shortDescription = entity?.descriptions?.en?.value || searchResult?.description || null;
  const wikiTitle = entity?.sitelinks?.enwiki?.title || searchResult?.label || name;

  const hqLabels = entity ? await resolveLabels(entityIds(entity, "P159")) : [];
  const industryLabels = entity ? await resolveLabels(entityIds(entity, "P452")) : [];
  const exchangeLabels = entity ? await resolveLabels(entityIds(entity, "P414")) : [];
  const ticker = entity ? stringClaims(entity, "P249")[0] || null : null;
  const stockExchange = exchangeLabels[0] || null;
  const description = entity ? await wikipediaSummary(wikiTitle, name) || truncate(shortDescription || "", 200) || null : null;
  const domains = sectorsForCompany(name, industryLabels);

  const company = {
    id: slugify(name),
    name,
    logo,
    logoDomain: domain,
    website,
    hq: hqLabels[0] || null,
    founded,
    size,
    description,
    stage: inferStage({ founded, stockExchange, ticker }),
    domains,
    sector: domains[0],
    careersUrl: null,
    ats: null,
    atsSlug: null,
  };

  const missing = missingFields(company);
  return {
    company,
    found: Boolean(entity),
    wikidataId: searchResult?.id || null,
    wikidataLabel: searchResult?.label || null,
    shortDescription,
    stockExchange,
    ticker,
    missing,
  };
}

async function main() {
  const enriched = [];
  const failed = [];

  for (let i = 0; i < companies.length; i += BATCH_SIZE) {
    const batch = companies.slice(i, i + BATCH_SIZE);
    const results = [];
    for (const name of batch) {
      try {
        results.push({ name, status: "fulfilled", value: await enrichCompany(name) });
      } catch (reason) {
        results.push({ name, status: "rejected", reason });
      }
    }

    results.forEach((result) => {
      const name = result.name;
      if (result.status === "rejected") {
        failed.push(failedRecord(name, null, result.reason?.message || "unexpected error"));
        console.log(`✗ ${name} (${result.reason?.message || "failed"})`);
        return;
      }

      const value = result.value;
      if (!value.found) {
        failed.push(failedRecord(name, value, "not found"));
        console.log(`✗ ${name} (not found)`);
      } else if (value.missing.length > 0) {
        failed.push(failedRecord(name, value));
        console.log(`✗ ${name} (missing ${value.missing.join(", ")})`);
      } else {
        enriched.push(value.company);
        console.log(`✓ ${name}`);
      }
    });

    if (i + BATCH_SIZE < companies.length) await sleep(BATCH_DELAY_MS);
  }

  await mkdir("data", { recursive: true });
  await writeFile("data/companies.json", `${JSON.stringify(enriched, null, 2)}\n`);
  await writeFile("data/companies-failed.json", `${JSON.stringify(failed, null, 2)}\n`);

  console.log("");
  console.log(`Done. ${enriched.length - failed.length} succeeded, ${failed.length} failed or incomplete.`);
  if (failed.length > 0) {
    console.log(`Failed/incomplete: ${failed.map((item) => item.name).join(", ")}`);
  }
}

if (import.meta.url === new URL(process.argv[1], "file:").href) {
  main().catch((err) => {
    console.error(err);
    process.exitCode = 1;
  });
}
