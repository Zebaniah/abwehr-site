import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const projectRoot = process.cwd();
const repoRoot =
  path.basename(projectRoot) === "abwehr-site" ? path.resolve(projectRoot, "../..") : projectRoot;

function normalize(value) {
  return String(value || "").trim().toLowerCase();
}

function loadUsers() {
  const filePath = path.join(repoRoot, "data/auth/users.json");
  return JSON.parse(fs.readFileSync(filePath, "utf8"));
}

export function findLocalUser(username) {
  const lookup = normalize(username);
  if (!lookup) return null;
  return loadUsers().find((entry) => normalize(entry?.username) === lookup) || null;
}

export function verifyLocalPassword(user, password) {
  const storedHash = String(user?.password?.hash || "");
  const salt = String(user?.password?.salt || "");
  if (!storedHash || !salt || String(user?.password?.algorithm || "").toLowerCase() !== "scrypt") {
    return false;
  }

  const derived = crypto.scryptSync(String(password || ""), salt, storedHash.length / 2);
  const expected = Buffer.from(storedHash, "hex");
  return derived.length === expected.length && crypto.timingSafeEqual(derived, expected);
}

export function sanitizeLoginUsername(username) {
  return String(username || "").trim();
}
