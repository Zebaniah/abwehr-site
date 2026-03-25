import crypto from "node:crypto";
import { readJson } from "./repo-store.js";

function normalize(value) {
  return String(value || "").trim().toLowerCase();
}

function loadUsers() {
  return readJson("data/auth/users.json", []);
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
