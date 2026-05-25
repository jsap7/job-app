import { promises as fs } from "fs";
import { join } from "path";
import { NextResponse } from "next/server";

export const runtime = "nodejs";

const SCOPE_PATH = join(process.cwd(), "data", "scope.json");

export async function POST(req) {
  let body;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const { scope } = body;
  if (!scope || typeof scope !== "object") {
    return NextResponse.json({ error: "No scope provided." }, { status: 400 });
  }

  try {
    await fs.writeFile(SCOPE_PATH, JSON.stringify(scope, null, 2), "utf8");
    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ error: "Failed to save scope." }, { status: 500 });
  }
}
