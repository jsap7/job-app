import * as cheerio from "cheerio";
import { Database } from "bun:sqlite";
import { join } from "path";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const DB_PATH = join(process.cwd(), "data", "meerko.db");

const ATS_SELECTORS = [
  // Greenhouse
  "#content .job__description",
  ".job-post-description",
  "#app_body",
  // Ashby
  '[data-testid="job-description"]',
  ".ashby-job-posting-brief-description",
  // Lever
  ".posting-description",
  '[data-qa="job-description"]',
  // Generic fallback blocks
  "main article",
  "main section",
  "main",
  "article",
];

async function fetchDescription(url) {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 10000);

  try {
    const res = await fetch(url, {
      signal: ac.signal,
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
        Accept: "text/html,application/xhtml+xml,*/*",
        "Accept-Language": "en-US,en;q=0.9",
      },
    });
    clearTimeout(timer);

    if (!res.ok) return null;

    const html = await res.text();
    const $ = cheerio.load(html);

    $("script, style, nav, header, footer, noscript, aside").remove();

    for (const sel of ATS_SELECTORS) {
      const el = $(sel).first();
      if (el.length) {
        const text = el.text().replace(/\s+/g, " ").trim();
        if (text.length > 200) return text.slice(0, 3000);
      }
    }

    // Fallback: largest content block
    let best = "";
    $("div, section").each((_, el) => {
      const text = $(el).text().replace(/\s+/g, " ").trim();
      if (text.length > best.length && text.length <= 20000) best = text;
    });

    return best.length > 200 ? best.slice(0, 3000) : null;
  } catch {
    clearTimeout(timer);
    return null;
  }
}

export async function POST(req) {
  let body;
  try {
    body = await req.json();
  } catch {
    return new Response(JSON.stringify({ error: "Invalid JSON" }), { status: 400 });
  }

  const { jobIds = [] } = body;
  if (!jobIds.length) {
    return new Response(JSON.stringify({ error: "jobIds required" }), { status: 400 });
  }

  let db;
  try {
    db = new Database(DB_PATH);
  } catch {
    return new Response(JSON.stringify({ error: "Database error" }), { status: 500 });
  }

  const placeholders = jobIds.map(() => "?").join(",");
  const jobs = db
    .prepare(
      `SELECT j.id, j.title, j.url, j.description, c.name as company
       FROM jobs j JOIN companies c ON j.company_id = c.id
       WHERE j.id IN (${placeholders})`,
    )
    .all(...jobIds);

  const updateStmt = db.prepare(
    "UPDATE jobs SET description = ?, description_fetched_at = ? WHERE id = ?",
  );

  const encoder = new TextEncoder();

  const stream = new ReadableStream({
    async start(controller) {
      let withDescription = 0;
      let withoutDescription = 0;

      for (let i = 0; i < jobs.length; i++) {
        const job = jobs[i];

        if (job.description) {
          withDescription++;
          controller.enqueue(
            encoder.encode(
              `data: ${JSON.stringify({
                type: "progress",
                jobId: job.id,
                index: i + 1,
                total: jobs.length,
                company: job.company,
                title: job.title,
                hasDescription: true,
                cached: true,
              })}\n\n`,
            ),
          );
          continue;
        }

        const description = await fetchDescription(job.url);
        const now = new Date().toISOString();

        try {
          updateStmt.run(description, now, job.id);
        } catch {
          // ignore write errors
        }

        if (description) withDescription++;
        else withoutDescription++;

        controller.enqueue(
          encoder.encode(
            `data: ${JSON.stringify({
              type: "progress",
              jobId: job.id,
              index: i + 1,
              total: jobs.length,
              company: job.company,
              title: job.title,
              hasDescription: !!description,
            })}\n\n`,
          ),
        );
      }

      controller.enqueue(
        encoder.encode(
          `data: ${JSON.stringify({ type: "done", withDescription, withoutDescription })}\n\n`,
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
