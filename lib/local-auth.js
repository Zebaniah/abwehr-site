import crypto from "node:crypto";
import { findSiteAccountByUsername, findSiteAccountByUsernameAsync } from "./site-accounts.js";

function normalize(value) {
  return String(value || "").trim().toLowerCase();
}

export function findLocalUser(username) {
  const lookup = normalize(username);
  if (!lookup) return null;
  const account = findSiteAccountByUsername(lookup);
  if (!account?.password?.hash) return null;
  return account;
}

export async function findLocalUserAsync(username) {
  const lookup = normalize(username);
  if (!lookup) return null;
  const account = await findSiteAccountByUsernameAsync(lookup);
  if (!account?.password?.hash) return null;
  return account;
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
