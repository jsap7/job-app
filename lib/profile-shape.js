// Shared candidate-profile shape helpers. Pure JS — safe on client and server.

export const SENIORITY = ["junior", "mid", "senior"];

export const EMPTY_EXPERIENCE = { company: "", role: "", duration: "", highlights: [] };
export const EMPTY_PROJECT = { name: "", description: "", tech: [] };
export const EMPTY_EDUCATION = { school: "", degree: "", year: "" };

const str = (v) => (typeof v === "string" ? v : "");
const arr = (v) => (Array.isArray(v) ? v : []);

// Coerce any (possibly partial/garbled) object into the full profile shape so
// the editor and renderer never hit undefined.
export function normalizeProfile(raw) {
  const r = raw || {};
  return {
    name: str(r.name),
    title: str(r.title),
    summary: str(r.summary),
    githubUsername: str(r.githubUsername),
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
