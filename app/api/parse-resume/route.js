import Anthropic from "@anthropic-ai/sdk";
import { NextResponse } from "next/server";

export const runtime = "nodejs";

// The candidate model. Note: claude-sonnet-4-20250514 is deprecated (retires
// 2026-06-15). Swap to "claude-sonnet-4-6" here to move to current Sonnet.
const MODEL = "claude-sonnet-4-20250514";
const MAX_RESUME_CHARS = 50000;

const client = new Anthropic(); // reads ANTHROPIC_API_KEY from the environment

const SYSTEM = `You are a resume analyst for a job-matching platform. You are given the raw text extracted from a candidate's PDF resume.

Analyze it and produce a single structured candidate profile by calling the save_candidate_profile tool exactly once. Guidelines:
- Use only information supported by the resume text. Do not invent employers, titles, or dates.
- "summary" is a realistic 2-3 sentence description of who the candidate is, written in third person.
- "skills" are concrete technologies, tools, languages, and methods actually mentioned.
- "seniority" must be inferred from years of experience, scope, and titles: "junior" (~0-2 yrs), "mid" (~3-6 yrs), "senior" (7+ yrs or lead/staff/principal titles).
- "domains" are 2-5 high-level areas the candidate works in (e.g. "AI/ML", "Frontend", "Distributed Systems", "Consumer Apps").
- If a section has no supporting information, return an empty array (or empty string for scalar fields). Never fabricate to fill a field.`;

const PROFILE_TOOL = {
  name: "save_candidate_profile",
  description: "Save the structured candidate profile extracted from the resume.",
  input_schema: {
    type: "object",
    additionalProperties: false,
    properties: {
      name: { type: "string", description: "Candidate full name" },
      title: { type: "string", description: 'Professional title, e.g. "Full Stack Engineer"' },
      summary: { type: "string", description: "2-3 sentence realistic summary of the candidate" },
      skills: {
        type: "array",
        description: "Concrete skills mentioned in the resume",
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

export async function POST(req) {
  let body;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const resumeText = typeof body?.resumeText === "string" ? body.resumeText.trim() : "";
  if (resumeText.length < 30) {
    return NextResponse.json(
      { error: "Could not read enough text from the resume. Is it a text-based PDF (not a scan)?" },
      { status: 400 },
    );
  }

  try {
    const message = await client.messages.create({
      model: MODEL,
      max_tokens: 8192,
      // Stable instructions are cached; the volatile resume text goes in the
      // user turn after the cache breakpoint.
      system: [{ type: "text", text: SYSTEM, cache_control: { type: "ephemeral" } }],
      tools: [PROFILE_TOOL],
      tool_choice: { type: "tool", name: "save_candidate_profile" },
      messages: [
        {
          role: "user",
          content: `Here is the extracted resume text:\n\n${resumeText.slice(0, MAX_RESUME_CHARS)}`,
        },
      ],
    });

    const toolUse = message.content.find((b) => b.type === "tool_use");
    if (!toolUse) {
      return NextResponse.json({ error: "Model did not return a structured profile." }, { status: 502 });
    }

    return NextResponse.json({ profile: toolUse.input });
  } catch (err) {
    if (err instanceof Anthropic.AuthenticationError) {
      return NextResponse.json({ error: "Server API key is invalid or missing." }, { status: 500 });
    }
    if (err instanceof Anthropic.RateLimitError) {
      return NextResponse.json({ error: "Rate limited. Please try again shortly." }, { status: 429 });
    }
    if (err instanceof Anthropic.APIError) {
      return NextResponse.json({ error: `Anthropic API error: ${err.message}` }, { status: err.status ?? 502 });
    }
    return NextResponse.json({ error: "Unexpected error analyzing the resume." }, { status: 500 });
  }
}
