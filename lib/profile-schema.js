// Shared Anthropic tool schema for producing a structured candidate profile.
// Used by /api/parse-resume and /api/github so both routes guarantee the same
// shape via forced tool use. (githubUsername is set server-side, not by the
// model, so it is intentionally not part of this schema.)

export const PROFILE_TOOL = {
  name: "save_candidate_profile",
  description: "Save the structured candidate profile.",
  input_schema: {
    type: "object",
    additionalProperties: false,
    properties: {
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
    },
    required: [
      "name", "title", "summary", "skills", "experience",
      "projects", "education", "seniority", "domains",
    ],
  },
};
