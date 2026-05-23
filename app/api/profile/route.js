import { NextResponse } from "next/server";
import { readProfile, writeProfile, deleteProfile } from "@/lib/profile-store";
import { normalizeProfile } from "@/lib/profile-shape";

export const runtime = "nodejs";

export async function GET() {
  try {
    const profile = await readProfile();
    return NextResponse.json({ profile });
  } catch {
    return NextResponse.json({ error: "Could not read the saved profile." }, { status: 500 });
  }
}

export async function POST(req) {
  let body;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }
  // Accept either the profile object directly or { profile: {...} }.
  const incoming = body && typeof body === "object" && body.profile ? body.profile : body;
  if (!incoming || typeof incoming !== "object") {
    return NextResponse.json({ error: "Missing profile data." }, { status: 400 });
  }
  const profile = normalizeProfile(incoming);
  try {
    await writeProfile(profile);
    return NextResponse.json({ ok: true, profile });
  } catch {
    return NextResponse.json({ error: "Could not save the profile." }, { status: 500 });
  }
}

export async function DELETE() {
  try {
    await deleteProfile();
    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ error: "Could not clear the profile." }, { status: 500 });
  }
}
