// Shared data for Meerko.
// Real companies are served from data/companies.json through /api/companies.

export const JOBS = [];

export const COMPANIES = [];

// Active applications — fictional pipeline.
export const APPLICATIONS = [
  { id: "a_01", co: "Anthropic", domain: "anthropic.com", coInit: "An", role: "Senior Backend Engineer, Inference", stage: "offer", stageLabel: "Offer", note: "Offer call scheduled Fri", date: "2d ago", match: 96 },
  { id: "a_02", co: "Stripe", domain: "stripe.com", coInit: "S", role: "Backend Engineer · Payments", stage: "onsite", stageLabel: "Onsite", note: "Virtual onsite Thursday", date: "6d ago", match: 89 },
  { id: "a_03", co: "Cloudflare", domain: "cloudflare.com", coInit: "Cf", role: "Systems Engineer · Edge Network", stage: "screen", stageLabel: "Phone screen", note: "Recruiter screen done", date: "1w ago", match: 81 },
];

// Dismissed roles — kept for match signal.
export const ARCHIVED = [
  { id: "x_01", co: "Meta", domain: "meta.com", coInit: "M", role: "Production Engineer · Infra", reason: "Comp below floor", match: 76 },
  { id: "x_02", co: "Google", domain: "google.com", coInit: "G", role: "Software Engineer III · Borg", reason: "Not remote-friendly", match: 78 },
  { id: "x_03", co: "Coinbase", domain: "coinbase.com", coInit: "Cb", role: "Backend Engineer · Exchange", reason: "Stack mismatch", match: 72 },
  { id: "x_04", co: "Microsoft", domain: "microsoft.com", coInit: "Ms", role: "Software Engineer · Azure Core", reason: "Team too large", match: 70 },
  { id: "x_05", co: "Netflix", domain: "netflix.com", coInit: "N", role: "Senior Engineer · Streaming Platform", reason: "Role paused", match: 68 },
];
