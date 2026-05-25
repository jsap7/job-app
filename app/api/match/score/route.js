import Anthropic from "@anthropic-ai/sdk";
import { Database } from "bun:sqlite";
import { join } from "path";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MODEL = "claude-haiku-4-5-20251001";
const DB_PATH = join(process.cwd(), "data", "meerko.db");
const client = new Anthropic();
const BATCH_SIZE = 15;

function profileSummary(profile) {
  const parts = [];
  if (profile.name) parts.push(`Name: ${profile.name}`);
  if (profile.title) parts.push(`Title: ${profile.title}`);
  if (profile.seniority) parts.push(`Seniority: ${profile.seniority}`);
  if (Array.isArray(profile.skills) && profile.skills.length)
    parts.push(`Skills: ${profile.skills.slice(0, 15).join(", ")}`);
  if (Array.isArray(profile.domains) && profile.domains.length)
    parts.push(`Domains: ${profile.domains.slice(0, 8).join(", ")}`);
  if (profile.summary) parts.push(`Bio: ${profile.summary}`);
  return parts.join("\n") || "No profile data available.";
}

function buildSystem(profileText, scope) {
  return `You are scoring job listings for a candidate. For each job, output a fit score and brief analysis.

Candidate:
${profileText}

Search scope:
Roles: ${(scope.roles || []).join(", ") || "any"}
Seniority: ${(scope.seniority || []).join(", ") || "any"}
Sectors: ${(scope.sectors || []).join(", ") || "any"}
Notes: ${scope.notes || "none"}

Scoring rubric:
90-100: Near-perfect fit — title, level, domain, and skills all match strongly
70-89:  Good fit — most dimensions match, minor gaps
50-69:  Decent fit — worth considering, some meaningful gaps
30-49:  Weak fit — possible stretch, significant misalignment
0-29:   Poor fit — role is clearly wrong for this candidate

When a job has no description, score on title, department, company, and sector only. Be more conservative (cap at 75) since you lack full context.

Respond ONLY with a JSON array, no other text:
[
  {
    "id": "job-id",
    "score": 82,
    "summary": "One sentence on why this is or isn't a fit.",
    "pros": ["Specific strength 1", "Specific strength 2"],
    "cons": ["Specific gap 1"],
    "scored_without_description": false
  }
]`;
}

function jobText(job) {
  const lines = [
    `ID: ${job.id}`,
    `Title: ${job.title}`,
    `Company: ${job.company}`,
    `Sector: ${job.sector || "unknown"}`,
    `Department: ${job.department || "unknown"}`,
    `Seniority: ${job.seniority || "unknown"}`,
  ];
  if (job.description) {
    lines.push(`Description:\n${job.description.slice(0, 1500)}`);
  } else {
    lines.push(`Description: not available`);
  }
  return lines.join("\n");
}

export async function POST(req) {
  let body;
  try {
    body = await req.json();
  } catch {
    return new Response(JSON.stringify({ error: "Invalid JSON" }), { status: 400 });
  }

  const { jobIds = [], scope = {}, profile = {} } = body;
  if (!jobIds.length) {
    return new Response(JSON.stringify({ error: "jobIds required" }), { status: 400 });
  }

  let db;
  try {
    db = new Database(DB_PATH, { readonly: true });
  } catch {
    return new Response(JSON.stringify({ error: "Database error" }), { status: 500 });
  }

  const placeholders = jobIds.map(() => "?").join(",");
  const jobs = db
    .prepare(
      `SELECT j.id, j.title, j.department, j.seniority, j.description, j.url,
              c.name as company, c.sector
       FROM jobs j JOIN companies c ON j.company_id = c.id
       WHERE j.id IN (${placeholders})`,
    )
    .all(...jobIds);

  const batches = [];
  for (let i = 0; i < jobs.length; i += BATCH_SIZE) {
    batches.push(jobs.slice(i, i + BATCH_SIZE));
  }

  const systemPrompt = buildSystem(profileSummary(profile), scope);
  const encoder = new TextEncoder();

  const stream = new ReadableStream({
    async start(controller) {
      const allResults = [];

      for (let bi = 0; bi < batches.length; bi++) {
        const batch = batches[bi];
        let scores = [];

        try {
          const response = await client.messages.create({
            model: MODEL,
            max_tokens: 4096,
            system: systemPrompt,
            messages: [
              {
                role: "user",
                content: "Score these jobs:\n\n" + batch.map(jobText).join("\n\n---\n\n"),
              },
            ],
          });

          const raw = (response.content[0]?.text ?? "").trim();
          const stripped = raw.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "").trim();
          scores = JSON.parse(stripped);
        } catch {
          // On parse failure, give neutral scores so the run doesn't die
          scores = batch.map((j) => ({
            id: j.id,
            score: 50,
            summary: "Scoring error — manual review recommended.",
            pros: [],
            cons: [],
            scored_without_description: !j.description,
          }));
        }

        const jobMap = Object.fromEntries(batch.map((j) => [j.id, j]));
        for (const s of scores) {
          const job = jobMap[s.id];
          if (!job) continue;
          const result = {
            id: job.id,
            title: job.title,
            company: job.company,
            sector: job.sector,
            department: job.department,
            seniority: job.seniority,
            url: job.url,
            score: Math.max(0, Math.min(100, Math.round(s.score ?? 50))),
            summary: s.summary || "",
            pros: Array.isArray(s.pros) ? s.pros : [],
            cons: Array.isArray(s.cons) ? s.cons : [],
            scored_without_description: !job.description,
          };
          allResults.push(result);
        }

        controller.enqueue(
          encoder.encode(
            `data: ${JSON.stringify({
              type: "batch_done",
              batchIndex: bi + 1,
              totalBatches: batches.length,
              results: allResults,
            })}\n\n`,
          ),
        );

        if (bi < batches.length - 1) {
          await new Promise((r) => setTimeout(r, 200));
        }
      }

      // Sort by score descending
      allResults.sort((a, b) => b.score - a.score);

      controller.enqueue(
        encoder.encode(
          `data: ${JSON.stringify({
            type: "done",
            results: allResults,
          })}\n\n`,
        ),
      );

      controller.close();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      "X-Accel-Buffering": "no",
    },
  });
}
