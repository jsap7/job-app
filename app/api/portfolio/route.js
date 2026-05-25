import Anthropic from "@anthropic-ai/sdk";
import * as cheerio from "cheerio";
import { NextResponse } from "next/server";
import { ENRICH_TOOL } from "@/lib/profile-schema";
import { normalizeProfile } from "@/lib/profile-shape";

export const runtime = "nodejs";

const MODEL = "claude-sonnet-4-6";
const MAX_PAGES = 5;
const MAX_CONTENT_CHARS = 15000;
const FETCH_TIMEOUT_MS = 10000;
const PER_PAGE_CHARS = 6000;

const client = new Anthropic();

// Selectors for noise we strip before extracting readable text.
const NOISE_SELECTORS = [
  "script", "style", "noscript", "template", "svg", "iframe",
  "nav", "header", "footer",
  "[role='navigation']", "[role='banner']", "[role='contentinfo']",
  "[class*='cookie' i]", "[id*='cookie' i]",
  "[class*='consent' i]", "[id*='consent' i]",
  "[class*='banner' i]", "[class*='newsletter' i]",
  "[aria-hidden='true']",
].join(", ");

// Sub-pages that tend to carry real content about the person's work.
const CONTENT_HINTS = ["project", "work", "about", "portfolio", "case", "writing", "blog", "experience"];

function normalizeUrl(raw) {
  try {
    const u = new URL(raw);
    if (u.protocol !== "https:") return null;
    u.hash = "";
    // Drop trailing slash for stable dedup, keep query (some sites route on it).
    if (u.pathname.length > 1 && u.pathname.endsWith("/")) u.pathname = u.pathname.slice(0, -1);
    return u;
  } catch {
    return null;
  }
}

async function fetchHtml(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      redirect: "follow",
      signal: controller.signal,
      headers: {
        "User-Agent": "meerko-app portfolio fetcher",
        Accept: "text/html,application/xhtml+xml",
      },
    });
    if (!res.ok) return { ok: false, status: res.status };
    const ctype = res.headers.get("content-type") || "";
    if (!ctype.includes("html")) return { ok: false, status: 415 };
    // Final URL after redirects — used to detect off-site redirects.
    const finalUrl = res.url || url;
    const html = await res.text();
    return { ok: true, html, finalUrl };
  } catch (err) {
    return { ok: false, aborted: err?.name === "AbortError" };
  } finally {
    clearTimeout(timer);
  }
}

// Parse one HTML doc: clean readable text + same-origin content links.
function parsePage(html, pageUrl, origin) {
  const $ = cheerio.load(html);
  $(NOISE_SELECTORS).remove();

  const title = $("title").first().text().trim();
  const text = $("body").text().replace(/\s+/g, " ").trim();

  const links = new Set();
  $("a[href]").each((_, el) => {
    const href = $(el).attr("href");
    if (!href || href.startsWith("#") || href.startsWith("mailto:") || href.startsWith("tel:")) return;
    let abs;
    try {
      abs = new URL(href, pageUrl);
    } catch {
      return;
    }
    if (abs.origin !== origin) return; // internal only
    const u = normalizeUrl(abs.href);
    if (!u) return;
    const path = u.pathname.toLowerCase();
    if (CONTENT_HINTS.some((h) => path.includes(h))) links.add(u.href);
  });

  return { title, text, links: [...links] };
}

const SYSTEM = `You are enriching an EXISTING candidate profile using text scraped from the person's personal portfolio website. You receive two JSON blocks: the existing profile, and scraped portfolio content (page titles + readable text from the homepage and up to four internal pages such as /projects, /work, /about).

Produce an improved profile by calling save_candidate_profile exactly once.

The portfolio is the person describing their OWN work in their OWN words. Mine it specifically for:
- projects not already in the profile (match existing by name/description before adding)
- tech stack signals — concrete languages, frameworks, and tools they mention building with
- how they describe their work and what they care about (use this to sharpen the summary)
- design / product sensibility signals (visual craft, UX thinking, attention to detail)
- any links to live/shipped work

ADD-ONLY rules:
- NEVER remove or weaken anything already in the profile. Only add and improve.
- skills: keep ALL existing skills; add concrete technologies/frameworks the portfolio evidences. No duplicates (case-insensitive).
- projects: keep ALL existing projects; add notable ones described on the portfolio that aren't already present. Describe each HONESTLY from what the page actually says — do not invent metrics or scope.
- domains: keep all existing; add areas evident from the work.
- summary: improve it to reflect their genuinely strong areas and the voice/sensibility evident from the portfolio. 2-4 sentences.
- experience and education: preserve EXACTLY. Do not modify or drop entries.
- name, title, seniority: keep existing unless the portfolio clearly warrants otherwise.

STRENGTHS: keep any existing strengths. The portfolio is self-reported and not independently verified, so be conservative — only add a NEW strength when the portfolio shows real depth (multiple substantial projects in an area, shipped/live work). Calibrate honestly: a single described project is "exploratory" or at most "growing", not "strong". Each strength: the skill/area, a level (strong | growing | exploratory), and one sentence of evidence citing what on the portfolio supports it.`;

export async function POST(req) {
  let body;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const rawUrl = typeof body?.url === "string" ? body.url.trim() : "";
  const start = normalizeUrl(rawUrl);
  if (!start) {
    return NextResponse.json(
      { error: "Enter a valid https:// URL." },
      { status: 400 },
    );
  }
  const origin = start.origin;
  const existingProfile = normalizeProfile(body?.profile || {});

  // ---- 1. fetch the homepage ----
  const first = await fetchHtml(start.href);
  if (!first.ok) {
    if (first.aborted) {
      return NextResponse.json({ error: "The site took too long to respond. Try again." }, { status: 504 });
    }
    if (first.status === 404) {
      return NextResponse.json({ error: "That page returned 404 — check the URL." }, { status: 404 });
    }
    if (first.status === 415) {
      return NextResponse.json({ error: "That URL didn't return a web page." }, { status: 415 });
    }
    return NextResponse.json({ error: "Could not reach that site." }, { status: 502 });
  }

  // ---- 2. parse homepage + discover internal content links ----
  const pages = [];
  const visited = new Set();
  const queue = [];

  try {
    const home = parsePage(first.html, first.finalUrl, origin);
    visited.add(start.href);
    if (home.text) pages.push({ url: start.href, title: home.title, text: home.text.slice(0, PER_PAGE_CHARS) });
    for (const link of home.links) {
      if (!visited.has(link) && !queue.includes(link)) queue.push(link);
    }
  } catch {
    return NextResponse.json({ error: "Could not read that page's HTML." }, { status: 502 });
  }

  // ---- 3. follow up to MAX_PAGES-1 more internal links ----
  while (queue.length > 0 && pages.length < MAX_PAGES) {
    const next = queue.shift();
    if (visited.has(next)) continue;
    visited.add(next);

    const r = await fetchHtml(next);
    if (!r.ok) continue; // skip 404s / errors / non-html
    // Skip pages that redirected off-site.
    const finalUrl = normalizeUrl(r.finalUrl);
    if (!finalUrl || finalUrl.origin !== origin) continue;

    try {
      const parsed = parsePage(r.html, finalUrl.href, origin);
      if (parsed.text) {
        pages.push({ url: next, title: parsed.title, text: parsed.text.slice(0, PER_PAGE_CHARS) });
      }
      for (const link of parsed.links) {
        if (!visited.has(link) && !queue.includes(link)) queue.push(link);
      }
    } catch {
      continue; // parse failure on a sub-page is non-fatal
    }
  }

  if (pages.length === 0 || pages.every((p) => !p.text)) {
    return NextResponse.json(
      { error: "Couldn't extract any readable content from that site." },
      { status: 422 },
    );
  }

  // ---- 4. combine + truncate ----
  let content = "";
  for (const pg of pages) {
    const block = `## ${pg.title || pg.url}\n(${pg.url})\n${pg.text}\n\n`;
    if (content.length + block.length > MAX_CONTENT_CHARS) {
      content += block.slice(0, MAX_CONTENT_CHARS - content.length);
      break;
    }
    content += block;
  }

  const portfolioData = {
    url: start.href,
    domain: start.hostname.replace(/^www\./, ""),
    pagesScraped: pages.map((p) => p.url),
    content,
  };

  // ---- 5. enrich with Claude (forced tool use) ----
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
            `Scraped portfolio data JSON:\n${JSON.stringify(portfolioData)}`,
        },
      ],
    });

    const toolUse = message.content.find((b) => b.type === "tool_use");
    if (!toolUse) {
      return NextResponse.json({ error: "Model did not return an enriched profile." }, { status: 502 });
    }

    // portfolioUrl is owned by the server, not the model. Preserve any existing
    // github stats the model can't see.
    const profile = normalizeProfile({
      ...toolUse.input,
      portfolioUrl: start.href,
      githubUsername: existingProfile.githubUsername,
      github: existingProfile.github,
      linkedinExported: existingProfile.linkedinExported,
    });
    return NextResponse.json({ profile });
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
