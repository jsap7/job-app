// Shared candidate-profile shape helpers. Pure JS — safe on client and server.

export const SENIORITY = ["junior", "mid", "senior"];
export const STRENGTH_LEVELS = ["strong", "growing", "exploratory"];

export const EMPTY_EXPERIENCE = { company: "", role: "", duration: "", highlights: [] };
export const EMPTY_PROJECT = { name: "", description: "", tech: [] };
export const EMPTY_EDUCATION = { school: "", degree: "", year: "" };

const str = (v) => (typeof v === "string" ? v : "");
const arr = (v) => (Array.isArray(v) ? v : []);
const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const bool = (v) => v === true;

// GitHub-derived stats + contribution calendar. null when not connected.
function normalizeGithub(g) {
  if (!g || typeof g !== "object") return null;
  return {
    username: str(g.username),
    followers: num(g.followers),
    publicRepos: num(g.publicRepos),
    totalStars: num(g.totalStars),
    contributions: g.contributions == null ? null : num(g.contributions),
    topLanguages: arr(g.topLanguages)
      .map((l) => ({ name: str(l?.name), repos: num(l?.repos) }))
      .filter((l) => l.name),
    // weeks: array of weeks, each an array of { date, count }
    weeks: arr(g.weeks).map((w) => arr(w).map((d) => ({ date: str(d?.date), count: num(d?.count) }))),
  };
}

// Coerce any (possibly partial/garbled) object into the full profile shape so
// the editor and renderer never hit undefined.
export function normalizeProfile(raw) {
  const r = raw || {};
  return {
    name: str(r.name),
    title: str(r.title),
    summary: str(r.summary),
    githubUsername: str(r.githubUsername),
    portfolioUrl: str(r.portfolioUrl),
    linkedinExported: bool(r.linkedinExported),
    seniority: SENIORITY.includes(r.seniority) ? r.seniority : "mid",
    skills: arr(r.skills).map(str).filter(Boolean),
    domains: arr(r.domains).map(str).filter(Boolean),
    experience: arr(r.experience).map((e) => ({
      company: str(e?.company),
      role: str(e?.role),
      duration: str(e?.duration),
      highlights: arr(e?.highlights).map(str).filter(Boolean),
    })),
    projects: arr(r.projects).map((pr) => ({
      name: str(pr?.name),
      description: str(pr?.description),
      tech: arr(pr?.tech).map(str).filter(Boolean),
    })),
    education: arr(r.education).map((ed) => ({
      school: str(ed?.school),
      degree: str(ed?.degree),
      year: str(ed?.year),
    })),
    // Evidence-calibrated skill strengths (from GitHub analysis).
    strengths: arr(r.strengths)
      .map((s) => ({
        skill: str(s?.skill),
        level: STRENGTH_LEVELS.includes(s?.level) ? s.level : "growing",
        evidence: str(s?.evidence),
      }))
      .filter((s) => s.skill),
    github: normalizeGithub(r.github),
  };
}

export function emptyProfile() {
  return normalizeProfile({});
}

// "Jordan Park" -> "JP"; falls back to "—".
export function initials(name) {
  const parts = str(name).trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "—";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}
