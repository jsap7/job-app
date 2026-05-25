import Anthropic from "@anthropic-ai/sdk";
import { NextResponse } from "next/server";
import { ENRICH_TOOL } from "@/lib/profile-schema";
import { normalizeProfile } from "@/lib/profile-shape";

export const runtime = "nodejs";

const MODEL = "claude-sonnet-4-6";
const GH_API = "https://api.github.com";
const GH_GRAPHQL = "https://api.github.com/graphql";
const USERNAME_RE = /^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,38})$/;
const README_CHARS = 2000;
const MAX_REPOS = 20;

const client = new Anthropic();

function ghHeaders(extra = {}) {
  const headers = {
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": "meerko-app",
    ...extra,
  };
  if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  return headers;
}

const isRateLimited = (res) =>
  res.status === 429 ||
  (res.status === 403 && res.headers.get("x-ratelimit-remaining") === "0");

// Count the user's authored commits in a repo cheaply: ask for 1 per page and
// read the "last" page number from the Link header (per_page=1 → last == total).
async function userCommitCount(owner, repo) {
  try {
    const res = await fetch(
      `${GH_API}/repos/${owner}/${repo}/commits?author=${owner}&per_page=1`,
      { headers: ghHeaders() },
    );
    if (!res.ok) return 0;
    const link = res.headers.get("link");
    const m = link && link.match(/[?&]page=(\d+)>;\s*rel="last"/);
    if (m) return parseInt(m[1], 10);
    const arr = await res.json();
    return Array.isArray(arr) ? arr.length : 0;
  } catch {
    return 0;
  }
}

// Contribution calendar (the "commit graph") — GraphQL only, needs a token.
async function fetchContributions(login) {
  if (!process.env.GITHUB_TOKEN) return null;
  const query = `query($login:String!){user(login:$login){contributionsCollection{contributionCalendar{totalContributions weeks{contributionDays{date contributionCount}}}}}}`;
  try {
    const res = await fetch(GH_GRAPHQL, {
      method: "POST",
      headers: { Authorization: `Bearer ${process.env.GITHUB_TOKEN}`, "User-Agent": "meerko-app", "Content-Type": "application/json" },
      body: JSON.stringify({ query, variables: { login } }),
    });
    if (!res.ok) return null;
    const json = await res.json();
    const cal = json?.data?.user?.contributionsCollection?.contributionCalendar;
    if (!cal) return null;
    return {
      total: cal.totalContributions,
      weeks: cal.weeks.map((w) => w.contributionDays.map((d) => ({ date: d.date, count: d.contributionCount }))),
    };
  } catch {
    return null;
  }
}

const SYSTEM = `You are enriching an EXISTING candidate profile using data from the person's public GitHub. You receive two JSON blocks: the existing profile, and aggregated GitHub data (user info, repositories with the user's authored commit counts, languages, stars, fork flag, and recency, plus README excerpts for top repositories).

Produce an improved profile by calling save_candidate_profile exactly once.

ADD-ONLY rules:
- NEVER remove or weaken anything already in the profile. Only add and improve.
- skills: keep ALL existing skills; add concrete technologies/languages/frameworks evident from GitHub. No duplicates (case-insensitive). Presence in a repo is enough to LIST a skill — but listing it does NOT imply mastery (see strengths).
- projects: keep ALL existing projects; add notable repositories not already represented (match by name/description). Prefer original repos over forks. Describe each HONESTLY for its signal — e.g. call a low-activity repo "an early-stage demo" rather than overstating it. Summarize; do not copy README text.
- domains: keep all existing; add areas evident from the work.
- summary: improve it to reflect their GENUINELY strong areas (not weak ones). 2-4 sentences.
- experience and education: preserve EXACTLY. Do not modify or drop entries.
- name, title, seniority: keep existing unless GitHub clearly warrants otherwise.

STRENGTHS — the important part. Produce a calibrated "strengths" list (3-8 entries) for the candidate's most-evidenced areas. For each: the skill/area, a level, and one sentence of evidence citing concrete signals. Calibrate honestly:
- "strong": substantial AUTHORED work — many of the user's own commits sustained over months, AND/OR meaningful external validation (stars, forks), AND/OR depth (multiple repos / large codebases in that area).
- "growing": real but limited — some authored commits and a maintained repo, modest depth.
- "exploratory": minimal evidence — a single small repo, very few commits, a fork the user barely touched, or a demo/tutorial project.
A single small or low-activity app in a technology is EXPLORATORY, not strong — do not overstate it. Forks with near-zero authored commits are not evidence of skill. Weigh authored commit counts and recency heavily; raw repo existence counts for little.`;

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

  // ---- 1. user + repos ----
  let user, repos;
  try {
    const userRes = await fetch(`${GH_API}/users/${username}`, { headers: ghHeaders() });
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

    const reposRes = await fetch(`${GH_API}/users/${username}/repos?sort=pushed&per_page=${MAX_REPOS}`, { headers: ghHeaders() });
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

  // ---- 2. per-repo signals (languages + authored commit count), parallel ----
  const now = Date.now();
  const repoData = await Promise.all(
    repos.map(async (r) => {
      const [languages, userCommits] = await Promise.all([
        (async () => {
          try {
            const lr = await fetch(`${GH_API}/repos/${username}/${r.name}/languages`, { headers: ghHeaders() });
            if (!lr.ok) return [];
            const bytes = await lr.json();
            return Object.entries(bytes)
              .sort((a, b) => b[1] - a[1])
              .slice(0, 6)
              .map(([name]) => name);
          } catch {
            return [];
          }
        })(),
        userCommitCount(username, r.name),
      ]);
      return {
        name: r.name,
        description: r.description || "",
        primaryLanguage: r.language || "",
        languages,
        topics: Array.isArray(r.topics) ? r.topics : [],
        stars: r.stargazers_count || 0,
        forks: r.forks_count || 0,
        isFork: !!r.fork,
        userCommits,
        daysSincePush: r.pushed_at ? Math.round((now - Date.parse(r.pushed_at)) / 86400000) : null,
        ageDays: r.created_at ? Math.round((now - Date.parse(r.created_at)) / 86400000) : null,
        openIssues: r.open_issues_count || 0,
        url: r.html_url,
      };
    }),
  );

  // ---- 3. READMEs for the top 5 by stars (best-effort) ----
  const topRepos = [...repoData].sort((a, b) => b.stars - a.stars).slice(0, 5);
  const readmes = (
    await Promise.all(
      topRepos.map(async (r) => {
        try {
          const rr = await fetch(`${GH_API}/repos/${username}/${r.name}/readme`, {
            headers: ghHeaders({ Accept: "application/vnd.github.raw" }),
          });
          if (!rr.ok) return null;
          const text = await rr.text();
          return { repo: r.name, content: text.slice(0, README_CHARS) };
        } catch {
          return null;
        }
      }),
    )
  ).filter(Boolean);

  // ---- 4. contribution calendar (commit graph) ----
  const contributions = await fetchContributions(username);

  // ---- 5. server-owned display stats ----
  const totalStars = repoData.reduce((s, r) => s + r.stars, 0);
  const langCounts = {};
  for (const r of repoData) {
    if (r.primaryLanguage && !r.isFork) langCounts[r.primaryLanguage] = (langCounts[r.primaryLanguage] || 0) + 1;
  }
  const topLanguages = Object.entries(langCounts)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([name, repos]) => ({ name, repos }));

  const githubStats = {
    username,
    followers: user.followers || 0,
    publicRepos: user.public_repos || 0,
    totalStars,
    contributions: contributions ? contributions.total : null,
    topLanguages,
    weeks: contributions ? contributions.weeks : [],
  };

  const githubData = {
    user: {
      login: user.login,
      name: user.name,
      bio: user.bio,
      company: user.company,
      location: user.location,
      followers: user.followers,
      publicRepos: user.public_repos,
      contributionsLastYear: githubStats.contributions,
    },
    repos: repoData,
    readmes,
  };

  // ---- 6. enrich with Claude (forced tool use) ----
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
            `Aggregated GitHub data JSON:\n${JSON.stringify(githubData)}`,
        },
      ],
    });

    const toolUse = message.content.find((b) => b.type === "tool_use");
    if (!toolUse) {
      return NextResponse.json({ error: "Model did not return an enriched profile." }, { status: 502 });
    }

    // githubUsername and github stats are owned by the server, not the model.
    const profile = normalizeProfile({
      ...toolUse.input,
      githubUsername: username,
      github: githubStats,
      portfolioUrl: existingProfile.portfolioUrl,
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
