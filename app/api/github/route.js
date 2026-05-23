import Anthropic from "@anthropic-ai/sdk";
import { NextResponse } from "next/server";
import { PROFILE_TOOL } from "@/lib/profile-schema";
import { normalizeProfile } from "@/lib/profile-shape";

export const runtime = "nodejs";

const MODEL = "claude-sonnet-4-6";
const GH_API = "https://api.github.com";
const USERNAME_RE = /^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,38})$/;
const README_CHARS = 2500;

const client = new Anthropic();

function ghHeaders(extra = {}) {
  const headers = {
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": "ply-app",
    ...extra,
  };
  // Optional: raises the public rate limit from 60/hr to 5000/hr.
  if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  return headers;
}

const isRateLimited = (res) =>
  res.status === 429 ||
  (res.status === 403 && res.headers.get("x-ratelimit-remaining") === "0");

const SYSTEM = `You are enriching an EXISTING candidate profile using data from the person's public GitHub. You receive two JSON blocks: the existing profile and aggregated GitHub data (user info, repositories with languages and topics, and README excerpts for the top repositories).

Produce an improved profile by calling save_candidate_profile exactly once. Strict rules:
- NEVER remove or weaken anything already in the profile. Only add and improve.
- skills: keep ALL existing skills; add concrete technologies, languages, and frameworks evident from GitHub (repo languages, topics, READMEs). No duplicates (case-insensitive).
- projects: keep ALL existing projects; add notable repositories that are NOT already represented (match by name or description). Prefer original repos over forks. For each added project use the repo name, a concise one-sentence description (summarize — do not copy README text verbatim), and tech drawn from its languages/topics.
- domains: keep all existing; add high-level areas evident from the GitHub work.
- summary: improve it to reflect their open-source / GitHub work while preserving the substance of the existing summary. 2-4 sentences.
- experience and education: preserve EXACTLY as given. Do not modify or drop entries.
- name, title, seniority: keep the existing values unless GitHub clearly provides a better one; prefer keeping what exists.`;

async function fetchJson(url, extra) {
  const res = await fetch(url, { headers: ghHeaders(extra) });
  return res;
}

export async function POST(req) {
  let body;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const username = typeof body?.username === "string" ? body.username.trim().replace(/^@/, "") : "";
  if (!USERNAME_RE.test(username)) {
    return NextResponse.json({ error: "Enter a valid GitHub username." }, { status: 400 });
  }
  const existingProfile = normalizeProfile(body?.profile || {});

  // ---- 1. Gather public GitHub data ----
  let user, repos;
  try {
    const userRes = await fetchJson(`${GH_API}/users/${username}`);
    if (userRes.status === 404) {
      return NextResponse.json({ error: `GitHub user "@${username}" not found.` }, { status: 404 });
    }
    if (isRateLimited(userRes)) {
      return NextResponse.json(
        { error: "GitHub API rate limit reached. Add a GITHUB_TOKEN to .env.local or try again later." },
        { status: 429 },
      );
    }
    if (!userRes.ok) {
      return NextResponse.json({ error: "Could not reach the GitHub API." }, { status: 502 });
    }
    user = await userRes.json();

    const reposRes = await fetchJson(`${GH_API}/users/${username}/repos?sort=pushed&per_page=20`);
    if (isRateLimited(reposRes)) {
      return NextResponse.json(
        { error: "GitHub API rate limit reached. Add a GITHUB_TOKEN to .env.local or try again later." },
        { status: 429 },
      );
    }
    repos = reposRes.ok ? await reposRes.json() : [];
    if (!Array.isArray(repos)) repos = [];
  } catch {
    return NextResponse.json({ error: "Could not reach the GitHub API." }, { status: 502 });
  }

  // Languages per repo (best-effort, parallel).
  const repoData = await Promise.all(
    repos.map(async (r) => {
      let languages = [];
      try {
        const lr = await fetchJson(`${GH_API}/repos/${username}/${r.name}/languages`);
        if (lr.ok) languages = Object.keys(await lr.json());
      } catch {
        /* ignore per-repo language failures */
      }
      return {
        name: r.name,
        description: r.description || "",
        primaryLanguage: r.language || "",
        languages,
        topics: Array.isArray(r.topics) ? r.topics : [],
        stars: r.stargazers_count || 0,
        forks: r.forks_count || 0,
        isFork: !!r.fork,
        pushedAt: r.pushed_at,
        url: r.html_url,
      };
    }),
  );

  // READMEs for the top 5 repos by stars (best-effort).
  const topRepos = [...repoData].sort((a, b) => b.stars - a.stars).slice(0, 5);
  const readmes = (
    await Promise.all(
      topRepos.map(async (r) => {
        try {
          const rr = await fetchJson(
            `${GH_API}/repos/${username}/${r.name}/readme`,
            { Accept: "application/vnd.github.raw" },
          );
          if (!rr.ok) return null;
          const text = await rr.text();
          return { repo: r.name, content: text.slice(0, README_CHARS) };
        } catch {
          return null;
        }
      }),
    )
  ).filter(Boolean);

  const githubData = {
    user: {
      login: user.login,
      name: user.name,
      bio: user.bio,
      company: user.company,
      location: user.location,
      blog: user.blog,
      followers: user.followers,
      publicRepos: user.public_repos,
    },
    repos: repoData,
    readmes,
  };

  // ---- 2. Enrich with Claude (forced tool use) ----
  try {
    const message = await client.messages.create({
      model: MODEL,
      max_tokens: 8192,
      system: [{ type: "text", text: SYSTEM, cache_control: { type: "ephemeral" } }],
      tools: [PROFILE_TOOL],
      tool_choice: { type: "tool", name: "save_candidate_profile" },
      messages: [
        {
          role: "user",
          content:
            `Existing profile JSON:\n${JSON.stringify(existingProfile)}\n\n` +
            `Aggregated GitHub data JSON:\n${JSON.stringify(githubData)}`,
        },
      ],
    });

    const toolUse = message.content.find((b) => b.type === "tool_use");
    if (!toolUse) {
      return NextResponse.json({ error: "Model did not return an enriched profile." }, { status: 502 });
    }

    // githubUsername is owned by the server, not the model.
    const profile = normalizeProfile({ ...toolUse.input, githubUsername: username });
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
