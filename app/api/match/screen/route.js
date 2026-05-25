import Anthropic from "@anthropic-ai/sdk";
import { Database } from "bun:sqlite";
import { join } from "path";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MODEL = "claude-haiku-4-5-20251001";
const DB_PATH = join(process.cwd(), "data", "meerko.db");
const client = new Anthropic();
const BATCH_SIZE = 50;

function profileSummary(profile) {
  const parts = [];
  if (profile.name) parts.push(`Name: ${profile.name}`);
  if (profile.title) parts.push(`Title: ${profile.title}`);
  if (profile.seniority) parts.push(`Seniority: ${profile.seniority}`);
  if (Array.isArray(profile.skills) && profile.skills.length)
    parts.push(`Skills: ${profile.skills.slice(0, 10).join(", ")}`);
  if (profile.summary) parts.push(`Bio: ${profile.summary}`);
  return parts.join("\n") || "No profile data available.";
}

function buildSystem(summary, scope) {
  return `You are screening job listings for a candidate. Decide which titles are worth fetching full descriptions for.

Candidate:
${summary}

Looking for: ${(scope.roles || []).join(", ") || "engineering roles"}
Seniority: ${(scope.seniority || []).join(", ") || "any"}
Notes: ${scope.notes || "none"}

Be strict — if the title clearly doesn't match the candidate's target roles or level, skip it. If it could plausibly be a good fit, keep it.

Respond ONLY with a JSON array, no other text:
[
  { "id": "job-id", "decision": "keep", "reason": "brief reason" },
  { "id": "job-id", "decision": "skip", "reason": "brief reason" }
]`;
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
      `SELECT j.id, j.title, j.department, j.seniority, c.name as company, c.sector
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
      const allKept = [];
      const allSkipped = [];

      for (let bi = 0; bi < batches.length; bi++) {
        const batch = batches[bi];
        let decisions = [];

        try {
          const response = await client.messages.create({
            model: MODEL,
            max_tokens: 4096,
            system: systemPrompt,
            messages: [
              {
                role: "user",
                content:
                  "Screen these jobs:\n" +
                  batch
                    .map((j) => `${j.id} | ${j.title} | ${j.company} | ${j.seniority || "unknown"}`)
                    .join("\n"),
              },
            ],
          });

          const raw = (response.content[0]?.text ?? "").trim();
          const stripped = raw.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "").trim();
          decisions = JSON.parse(stripped);
        } catch {
          decisions = batch.map((j) => ({
            id: j.id,
            decision: "keep",
            reason: "screening error — defaulting to keep",
          }));
        }

        const jobMap = Object.fromEntries(batch.map((j) => [j.id, j]));
        const batchDecisions = [];
        for (const d of decisions) {
          const job = jobMap[d.id];
          if (!job) continue;
          const keep = d.decision === "keep";
          const entry = { id: job.id, title: job.title, company: job.company, sector: job.sector, reason: d.reason || "" };
          if (keep) allKept.push(entry);
          else allSkipped.push(entry);
          batchDecisions.push({ id: job.id, title: job.title, company: job.company, decision: keep ? "keep" : "skip", reason: d.reason || "" });
        }

        controller.enqueue(
          encoder.encode(
            `data: ${JSON.stringify({
              type: "batch_done",
              batchIndex: bi + 1,
              totalBatches: batches.length,
              kept: allKept,
              skipped: allSkipped,
              batchDecisions,
            })}\n\n`,
          ),
        );

        if (bi < batches.length - 1) {
          await new Promise((r) => setTimeout(r, 300));
        }
      }

      controller.enqueue(
        encoder.encode(
          `data: ${JSON.stringify({
            type: "done",
            kept: allKept,
            skipped: allSkipped,
            keptCount: allKept.length,
            skippedCount: allSkipped.length,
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
