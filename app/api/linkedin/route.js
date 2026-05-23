import Anthropic from "@anthropic-ai/sdk";
import { parse } from "csv-parse/sync";
import JSZip from "jszip";
import { NextResponse } from "next/server";
import { ENRICH_TOOL } from "@/lib/profile-schema";
import { normalizeProfile } from "@/lib/profile-shape";

export const runtime = "nodejs";

const MODEL = "claude-sonnet-4-6";
const MAX_DESCRIPTION_CHARS = 3000;
const MAX_RECOMMENDATION_CHARS = 1800;
const MAX_POSITIONS = 40;
const MAX_EDUCATION = 20;
const MAX_SKILLS = 120;
const MAX_RECOMMENDATIONS = 25;
const MAX_PROFILE_TEXT_CHARS = 80000;

const client = new Anthropic();

const CSV_SPECS = [
  { key: "profile", label: "Profile.csv", required: true },
  { key: "positions", label: "Positions.csv", required: false },
  { key: "education", label: "Education.csv", required: false },
  { key: "skills", label: "Skills.csv", required: false },
  { key: "recommendations", label: "Recommendations Received.csv", required: false },
];

const SYSTEM = `You are enriching an EXISTING candidate profile using LinkedIn data supplied by the candidate. You receive two JSON blocks: the existing profile, and LinkedIn data. The LinkedIn data may be either:
- cleaned CSV export data, where a basic export may only contain Profile.csv
- pasted text from the candidate's expanded LinkedIn profile page, including About, Featured, Activity, Experience, Education, Skills, Organizations, and other visible sections

Produce an improved profile by calling save_candidate_profile exactly once.

Use only the LinkedIn data actually present:
- For CSV exports, Profile.csv usually provides name, headline, summary, industry, and location. Positions.csv, Education.csv, Skills.csv, and Recommendations Received.csv are optional. If absent, do not infer those details from LinkedIn.
- For pasted profile text, parse the visible expanded sections. Mine Experience, Education, Skills, Organizations, Services, Featured, and Activity when present.
- Pasted LinkedIn text can contain duplicate sections, repeated cards, UI labels, analytics, private-to-you counts, "show all" text, buttons, and noisy feed/repost content. Deduplicate aggressively and ignore UI/analytics noise such as profile views, post impressions, search appearances, buttons, reaction/comment counts, and navigation labels.
- Use Activity and Featured posts cautiously as project/product narrative signal, especially for public launches, shipped product descriptions, and portfolio links. Do not add vanity metrics from reactions, comments, impressions, or views.
- Recommendations can support a strength, but do not quote private recommendation text directly.

ADD-ONLY rules:
- NEVER remove or weaken anything already in the profile. Only add and improve.
- skills: keep ALL existing skills; add concrete skills only if LinkedIn explicitly supports them. No duplicates (case-insensitive).
- experience: keep ALL existing roles. Improve role highlights or add missing roles only when LinkedIn explicitly lists the role or responsibilities; do not erase existing company/title/date information.
- education: keep ALL existing education. Add missing schools/degrees/fields/years only when LinkedIn explicitly lists them.
- projects: keep ALL existing projects. Add projects only when clearly present in Featured, Activity, Services, or role descriptions.
- domains: keep all existing; add high-level areas evident from present LinkedIn fields.
- summary: improve it to reflect the candidate's stated profile, roles, and strongest recurring themes. 2-4 sentences.
- name, title, seniority: keep existing unless LinkedIn clearly warrants an improvement.

STRENGTHS: keep any existing strengths. LinkedIn is mostly self-reported, so be conservative. Recommendations can support a strength, but do not overstate a skill from a bare skills list alone. Each strength must include the skill/area, level (strong | growing | exploratory), and one sentence of concrete evidence.`;

const str = (value, max = 1000) => {
  if (value == null) return "";
  return String(value).replace(/\s+/g, " ").trim().slice(0, max);
};

const keyFor = (value) =>
  String(value || "")
    .replace(/^\uFEFF/, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

function field(row, names, max) {
  const wanted = names.map(keyFor);
  for (const [key, value] of Object.entries(row || {})) {
    if (wanted.includes(keyFor(key))) return str(value, max);
  }
  return "";
}

function hasAnyValue(value) {
  if (Array.isArray(value)) return value.length > 0;
  if (value && typeof value === "object") return Object.values(value).some(hasAnyValue);
  return Boolean(value);
}

function compactObjects(values) {
  return values.filter((value) => Object.values(value).some(hasAnyValue));
}

function duration(start, end) {
  const s = str(start, 80);
  const e = str(end, 80);
  if (s && e) return `${s} - ${e}`;
  if (s) return `${s} - present`;
  return e;
}

function zipBasename(name) {
  return String(name || "").split("/").pop();
}

function canonicalCsvName(name) {
  return keyFor(zipBasename(name).replace(/\.csv$/i, ""));
}

function findCsvFile(zip, label) {
  const target = canonicalCsvName(label);
  for (const file of Object.values(zip.files)) {
    if (file.dir || !file.name.toLowerCase().endsWith(".csv")) continue;
    if (canonicalCsvName(file.name) === target) return file;
  }
  return null;
}

function parseCsvRows(label, text) {
  return parse(text, {
    bom: true,
    columns: true,
    relax_column_count: true,
    relax_quotes: true,
    skip_empty_lines: true,
    trim: true,
  }).filter((row) => Object.values(row).some((value) => str(value)));
}

function cleanProfile(rows) {
  const row = rows[0] || {};
  const firstName = field(row, ["First Name", "First"], 120);
  const lastName = field(row, ["Last Name", "Last"], 120);
  return {
    name: field(row, ["Name", "Full Name"], 200) || [firstName, lastName].filter(Boolean).join(" "),
    headline: field(row, ["Headline", "Title", "Professional Headline"], 300),
    summary: field(row, ["Summary", "About", "Description"], 5000),
    industry: field(row, ["Industry"], 200),
    location: field(row, ["Geo Location", "Location", "Country"], 200),
  };
}

function cleanPositions(rows) {
  return compactObjects(rows.map((row) => {
    const start = field(row, ["Started On", "Start Date", "Start", "From"], 80);
    const end = field(row, ["Finished On", "End Date", "End", "To"], 80);
    return {
      company: field(row, ["Company Name", "Company", "Organization"], 240),
      title: field(row, ["Title", "Role", "Position"], 240),
      duration: duration(start, end),
      startDate: start,
      endDate: end,
      location: field(row, ["Location"], 200),
      description: field(row, ["Description", "Summary"], MAX_DESCRIPTION_CHARS),
    };
  })).slice(0, MAX_POSITIONS);
}

function cleanEducation(rows) {
  return compactObjects(rows.map((row) => {
    const start = field(row, ["Start Date", "Start Year", "Started On", "Start"], 80);
    const end = field(row, ["End Date", "End Year", "Finished On", "End"], 80);
    return {
      school: field(row, ["School Name", "School"], 240),
      degree: field(row, ["Degree Name", "Degree"], 240),
      field: field(row, ["Field Of Study", "Field of Study", "Field"], 240),
      year: duration(start, end),
      startYear: start,
      endYear: end,
      notes: field(row, ["Notes", "Description", "Activities"], 1200),
    };
  })).slice(0, MAX_EDUCATION);
}

function cleanSkills(rows) {
  const seen = new Set();
  const skills = [];
  for (const row of rows) {
    const skill = field(row, ["Name", "Skill Name", "Skill"], 160);
    const key = skill.toLowerCase();
    if (!skill || seen.has(key)) continue;
    seen.add(key);
    skills.push(skill);
    if (skills.length >= MAX_SKILLS) break;
  }
  return skills;
}

function cleanRecommendations(rows) {
  return compactObjects(rows.map((row) => ({
    recommender: field(row, ["Recommender", "First Name", "Name"], 200),
    relationship: field(row, ["Relationship", "Recommendation Type"], 300),
    date: field(row, ["Created At", "Date", "Received Date"], 100),
    text: field(row, ["Text", "Recommendation", "Content", "Message"], MAX_RECOMMENDATION_CHARS),
  }))).slice(0, MAX_RECOMMENDATIONS);
}

function cleanDataFor(key, rows) {
  if (key === "profile") return cleanProfile(rows);
  if (key === "positions") return cleanPositions(rows);
  if (key === "education") return cleanEducation(rows);
  if (key === "skills") return cleanSkills(rows);
  if (key === "recommendations") return cleanRecommendations(rows);
  return rows;
}

function dataHasSignal(data) {
  return (
    hasAnyValue(data.profile) ||
    data.positions.length > 0 ||
    data.education.length > 0 ||
    data.skills.length > 0 ||
    data.recommendations.length > 0
  );
}

function cleanProfileText(text) {
  return String(text || "")
    .replace(/\r/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function parseLinkedInProfileText(profileText) {
  const cleaned = cleanProfileText(profileText);
  if (cleaned.length < 80) {
    return { error: "Paste the expanded LinkedIn profile text before analyzing.", status: 400 };
  }

  const truncated = cleaned.slice(0, MAX_PROFILE_TEXT_CHARS);
  const warnings = [];
  if (cleaned.length > MAX_PROFILE_TEXT_CHARS) {
    warnings.push("LinkedIn profile text was very long, so only the first part was analyzed.");
  }

  return {
    data: {
      source: "linkedin-profile-paste",
      profileText: truncated,
      notes: [
        "Text was copied from an expanded LinkedIn profile page.",
        "It may contain duplicated sections, UI labels, analytics counts, and repost/feed noise.",
      ],
    },
    warnings,
  };
}

async function parseLinkedInExport(file) {
  let zip;
  try {
    zip = await JSZip.loadAsync(await file.arrayBuffer());
  } catch {
    return { error: "Invalid zip file. Upload the LinkedIn archive exactly as downloaded.", status: 400 };
  }

  const warnings = [];
  const filesRead = [];
  const data = { profile: {}, positions: [], education: [], skills: [], recommendations: [] };

  for (const spec of CSV_SPECS) {
    const csvFile = findCsvFile(zip, spec.label);
    if (!csvFile) {
      if (spec.required) warnings.push(`${spec.label} was not found in the archive; continuing without it.`);
      continue;
    }

    filesRead.push(zipBasename(csvFile.name));
    let rows;
    try {
      rows = parseCsvRows(spec.label, await csvFile.async("string"));
    } catch (err) {
      warnings.push(`${spec.label} could not be parsed: ${err.message}`);
      continue;
    }

    data[spec.key] = cleanDataFor(spec.key, rows);
  }

  if (!dataHasSignal(data)) {
    return {
      error: "No usable LinkedIn profile data was found. Make sure the archive includes Profile.csv.",
      status: 422,
      warnings,
    };
  }

  return {
    data: {
      source: "linkedin-data-export",
      filesRead,
      ...data,
    },
    warnings,
  };
}

async function enrichLinkedIn(existingProfile, linkedInData, warnings = []) {
  try {
    const message = await client.messages.create({
      model: MODEL,
      max_tokens: 8192,
      system: [{ type: "text", text: SYSTEM, cache_control: { type: "ephemeral" } }],
      tools: [ENRICH_TOOL],
      tool_choice: { type: "tool", name: "save_candidate_profile" },
      messages: [
        {
          role: "user",
          content:
            `Existing profile JSON:\n${JSON.stringify(existingProfile)}\n\n` +
            `LinkedIn data JSON:\n${JSON.stringify(linkedInData)}`,
        },
      ],
    });

    const toolUse = message.content.find((b) => b.type === "tool_use");
    if (!toolUse) {
      return NextResponse.json({ error: "Model did not return an enriched profile." }, { status: 502 });
    }

    const profile = normalizeProfile({
      ...toolUse.input,
      githubUsername: existingProfile.githubUsername,
      github: existingProfile.github,
      portfolioUrl: existingProfile.portfolioUrl,
      linkedinExported: true,
    });

    return NextResponse.json({ profile, warnings });
  } catch (err) {
    if (err instanceof Anthropic.AuthenticationError) {
      return NextResponse.json({ error: "Server API key is invalid or missing." }, { status: 500 });
    }
    if (err instanceof Anthropic.RateLimitError) {
      return NextResponse.json({ error: "Claude is rate limited. Please try again shortly." }, { status: 429 });
    }
    if (err instanceof Anthropic.APIError) {
      return NextResponse.json({ error: `Anthropic API error: ${err.message}` }, { status: err.status ?? 502 });
    }
    return NextResponse.json({ error: "Unexpected error enriching the profile." }, { status: 500 });
  }
}

export async function POST(req) {
  const contentType = req.headers.get("content-type") || "";

  if (contentType.includes("application/json")) {
    let body;
    try {
      body = await req.json();
    } catch {
      return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
    }

    const existingProfile = normalizeProfile(body?.profile || {});
    const parsed = parseLinkedInProfileText(body?.profileText);
    if (parsed.error) {
      return NextResponse.json({ error: parsed.error, warnings: parsed.warnings || [] }, { status: parsed.status || 400 });
    }

    return enrichLinkedIn(existingProfile, parsed.data, parsed.warnings);
  }

  let form;
  try {
    form = await req.formData();
  } catch {
    return NextResponse.json({ error: "Upload a LinkedIn .zip export or paste expanded profile text." }, { status: 400 });
  }

  const file = form.get("file");
  if (!file || typeof file.arrayBuffer !== "function") {
    return NextResponse.json({ error: "Choose the LinkedIn .zip export file to upload." }, { status: 400 });
  }
  if (typeof file.name === "string" && !file.name.toLowerCase().endsWith(".zip")) {
    return NextResponse.json({ error: "Upload the .zip file LinkedIn emailed to you." }, { status: 400 });
  }

  let existingProfile;
  try {
    const rawProfile = form.get("profile");
    existingProfile = normalizeProfile(rawProfile ? JSON.parse(String(rawProfile)) : {});
  } catch {
    return NextResponse.json({ error: "Invalid profile data sent with the upload." }, { status: 400 });
  }

  const parsed = await parseLinkedInExport(file);
  if (parsed.error) {
    return NextResponse.json(
      { error: parsed.error, warnings: parsed.warnings || [] },
      { status: parsed.status || 400 },
    );
  }

  return enrichLinkedIn(existingProfile, parsed.data, parsed.warnings);
}
