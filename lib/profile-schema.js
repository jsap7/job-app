// Shared Anthropic tool schemas for producing a structured candidate profile.
// Used by /api/parse-resume (PROFILE_TOOL) and /api/github (ENRICH_TOOL) so
// both routes guarantee the same shape via forced tool use.
//
// Fields the SERVER owns (githubUsername, github stats, portfolioUrl,
// linkedinExported) are intentionally not in these schemas — they are attached
// after the model call.

const BASE_PROPERTIES = {
  name: { type: "string", description: "Candidate full name" },
  title: { type: "string", description: 'Professional title, e.g. "Full Stack Engineer"' },
  summary: { type: "string", description: "2-4 sentence realistic summary of the candidate" },
  skills: {
    type: "array",
    description: "Concrete skills, technologies, languages, and tools",
    items: { type: "string" },
  },
  experience: {
    type: "array",
    items: {
      type: "object",
      additionalProperties: false,
      properties: {
        company: { type: "string" },
        role: { type: "string" },
        duration: { type: "string", description: 'e.g. "2021 — present" or "2 yrs"' },
        highlights: { type: "array", items: { type: "string" } },
      },
      required: ["company", "role", "duration", "highlights"],
    },
  },
  projects: {
    type: "array",
    items: {
      type: "object",
      additionalProperties: false,
      properties: {
        name: { type: "string" },
        description: { type: "string" },
        tech: { type: "array", items: { type: "string" } },
      },
      required: ["name", "description", "tech"],
    },
  },
  education: {
    type: "array",
    items: {
      type: "object",
      additionalProperties: false,
      properties: {
        school: { type: "string" },
        degree: { type: "string" },
        year: { type: "string" },
      },
      required: ["school", "degree", "year"],
    },
  },
  seniority: { type: "string", enum: ["junior", "mid", "senior"] },
  domains: { type: "array", items: { type: "string" } },
};

const BASE_REQUIRED = [
  "name", "title", "summary", "skills", "experience",
  "projects", "education", "seniority", "domains",
];

const STRENGTHS_PROPERTY = {
  strengths: {
    type: "array",
    description:
      "Evidence-calibrated skill strengths. Each is one skill/area with a level reflecting how much real GitHub evidence backs it.",
    items: {
      type: "object",
      additionalProperties: false,
      properties: {
        skill: { type: "string", description: "The skill or area, e.g. \"Rust\" or \"Distributed Systems\"" },
        level: {
          type: "string",
          enum: ["strong", "growing", "exploratory"],
          description:
            "strong = substantial authored work / external validation / depth; growing = real but limited; exploratory = minimal evidence (a single small repo, a fork, a demo).",
        },
        evidence: {
          type: "string",
          description: "One sentence citing the concrete signals (commits, stars, recency, # of repos) behind this level.",
        },
      },
      required: ["skill", "level", "evidence"],
    },
  },
};

export const PROFILE_TOOL = {
  name: "save_candidate_profile",
  description: "Save the structured candidate profile.",
  input_schema: {
    type: "object",
    additionalProperties: false,
    properties: BASE_PROPERTIES,
    required: BASE_REQUIRED,
  },
};

export const ENRICH_TOOL = {
  name: "save_candidate_profile",
  description: "Save the enriched candidate profile, including evidence-calibrated strengths.",
  input_schema: {
    type: "object",
    additionalProperties: false,
    properties: { ...BASE_PROPERTIES, ...STRENGTHS_PROPERTY },
    required: [...BASE_REQUIRED, "strengths"],
  },
};
