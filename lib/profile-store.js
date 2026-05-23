// Server-only filesystem store for the single candidate profile.
import { promises as fs } from "fs";
import path from "path";

const DATA_DIR = path.join(process.cwd(), "data");
const PROFILE_PATH = path.join(DATA_DIR, "profile.json");

export async function readProfile() {
  try {
    const raw = await fs.readFile(PROFILE_PATH, "utf8");
    return JSON.parse(raw);
  } catch (err) {
    if (err.code === "ENOENT") return null; // no profile saved yet
    throw err;
  }
}

export async function writeProfile(profile) {
  await fs.mkdir(DATA_DIR, { recursive: true });
  await fs.writeFile(PROFILE_PATH, JSON.stringify(profile, null, 2), "utf8");
}

export async function deleteProfile() {
  try {
    await fs.unlink(PROFILE_PATH);
  } catch (err) {
    if (err.code !== "ENOENT") throw err; // already gone is fine
  }
}
