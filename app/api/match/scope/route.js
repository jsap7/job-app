import Anthropic from "@anthropic-ai/sdk";
import { Database } from "bun:sqlite";
import { join } from "path";
import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MODEL = "claude-sonnet-4-6";
const DB_PATH = join(process.cwd(), "data", "meerko.db");
const client = new Anthropic();

let SECTORS = [];
let COMPANIES = [];
try {
  const db = new Database(DB_PATH, { readonly: true });
  SECTORS = db
    .prepare("SELECT DISTINCT c.sector FROM companies c WHERE c.sector IS NOT NULL ORDER BY c.sector")
    .all()
    .map((r) => r.sector);
  COMPANIES = db
    .prepare("SELECT name FROM companies WHERE name IS NOT NULL ORDER BY name ASC")
    .all()
    .map((r) => r.name);
} catch {
  // DB unavailable at init — will be empty
}

export async function GET() {
  return NextResponse.json({ sectors: SECTORS, companies: COMPANIES });
}

function profileSummary(profile) {
  const parts = [];
  if (profile.name) parts.push(`Name: ${profile.name}`);
  if (profile.title) parts.push(`Title: ${profile.title}`);
  if (profile.seniority) parts.push(`Seniority: ${profile.seniority}`);
  if (Array.isArray(profile.skills) && profile.skills.length) {
    parts.push(`Top skills: ${profile.skills.slice(0, 15).join(", ")}`);
  }
  if (Array.isArray(profile.domains) && profile.domains.length) {
    parts.push(`Domains: ${profile.domains.slice(0, 8).join(", ")}`);
  }
  if (profile.summary) parts.push(`Bio: ${profile.summary}`);
  return parts.join("\n") || "No profile data available.";
}

function buildSystem(summary) {
  return `You are a job search assistant helping a software engineer scope their search. You have their profile and a curated database of 17,000+ jobs at 170+ companies.

Have a short, focused conversation — 4-6 exchanges max. Ask one question at a time. Be concise. When you understand their goals well enough, output the final scope.

Available sectors: ${SECTORS.join(", ")}
Available companies: ${COMPANIES.join(", ")}

Candidate profile:
${summary}

━━━ RESPONSE FORMAT — follow exactly ━━━

For every non-final turn, respond with ONLY this JSON (no markdown, no other text):
{
  "message": "Your question or short acknowledgment",
  "choices": ["Option A", "Option B", "Other"],
  "multiSelect": false
}

Rules for choices:
• Include choices whenever the question has a defined set of answers (role types, sectors, seniority, yes/no, remote preference).
• Set multiSelect: true when multiple answers can apply simultaneously (e.g. picking sectors, picking seniority levels).
• Always include "Other" as the last choice when you offer options, so the user can type a custom response.
• You may omit choices (use []) only for genuinely open-ended questions where there's no natural option set.
• Keep the message short — one or two sentences max.

Suggested question order:
1. Role type (e.g. frontend, full-stack, backend, data) — single-select with a few options
2. Seniority level — multiSelect from [Entry, Junior, Mid, Senior]
3. Sectors of interest — multiSelect from the available sectors list
4. Remote preference — single-select
5. Any specific companies or other notes (optional, can skip if enough info)

When you have enough information, respond with ONLY this JSON (no other text):
{
  "done": true,
  "scope": {
    "roles": ["frontend engineer", "software engineer"],
    "sectors": ["AI/ML", "Fintech"],
    "excludedSectors": [],
    "targetCompanies": [],
    "openToAnyCompany": true,
    "seniority": ["mid", "senior"],
    "remote": null,
    "notes": "Prefers product-focused companies"
  }
}`;
}

export async function POST(req) {
  let body;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const { messages = [], profile = {} } = body;

  if (!Array.isArray(messages) || messages.length === 0) {
    return NextResponse.json({ error: "messages array is required." }, { status: 400 });
  }

  try {
    const response = await client.messages.create({
      model: MODEL,
      max_tokens: 1024,
      system: [
        {
          type: "text",
          text: buildSystem(profileSummary(profile)),
          cache_control: { type: "ephemeral" },
        },
      ],
      messages,
    });

    const raw = (response.content[0]?.text ?? "").trim();

    // Strip markdown code fences if Claude wraps the JSON
    const stripped = raw.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "").trim();

    try {
      const parsed = JSON.parse(stripped);
      if (parsed.done === true && parsed.scope) {
        return NextResponse.json({ done: true, scope: parsed.scope });
      }
      return NextResponse.json({
        done: false,
        message: parsed.message || stripped,
        choices: Array.isArray(parsed.choices) ? parsed.choices : [],
        multiSelect: parsed.multiSelect === true,
      });
    } catch {
      // Claude didn't follow the format — return raw as plain message
      return NextResponse.json({ done: false, message: raw, choices: [], multiSelect: false });
    }
  } catch (err) {
    if (err instanceof Anthropic.AuthenticationError) {
      return NextResponse.json({ error: "API key is invalid." }, { status: 500 });
    }
    if (err instanceof Anthropic.RateLimitError) {
      return NextResponse.json({ error: "Rate limited. Try again shortly." }, { status: 429 });
    }
    return NextResponse.json({ error: "Failed to get response." }, { status: 500 });
  }
}
