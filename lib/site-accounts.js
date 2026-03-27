import crypto from "node:crypto";
import { readJson, readJsonAsync, writeJson, writeJsonAsync } from "./repo-store.js";

const USERS_PATH = "data/auth/users.json";
export const SESSION_COOKIE_NAME = "abwehr_session";

function normalize(value) {
  return String(value || "").trim();
}

function normalizeLower(value) {
  return normalize(value).toLowerCase();
}

function deriveAccountId(record) {
  const explicit = normalize(record?.accountId);
  if (explicit) return explicit;
  const base = normalizeLower(record?.username || record?.discordUserId || record?.memberLookup || crypto.randomUUID());
  const hash = crypto.createHash("sha1").update(base).digest("hex").slice(0, 12);
  return `acct_${hash}`;
}

export function normalizeAccountRecord(record) {
  const password = record?.password && typeof record.password === "object" ? { ...record.password } : null;
  const discordUserId = normalize(record?.discordUserId);
  const authMethods = Array.from(new Set([
    password?.hash ? "local" : "",
    discordUserId ? "discord" : "",
    ...(Array.isArray(record?.authMethods) ? record.authMethods.map((value) => normalizeLower(value)) : []),
  ].filter(Boolean)));

  return {
    ...record,
    accountId: deriveAccountId(record),
    username: normalize(record?.username),
    approved: Boolean(record?.approved),
    siteRole: normalizeLower(record?.siteRole),
    memberLookup: normalize(record?.memberLookup),
    password,
    authMethods,
    discordUserId,
    discordUsername: normalize(record?.discordUsername),
    discordGlobalName: normalize(record?.discordGlobalName),
    discordAvatar: normalize(record?.discordAvatar),
    discordLinkedAtUtc: normalize(record?.discordLinkedAtUtc),
    lastDiscordLoginAtUtc: normalize(record?.lastDiscordLoginAtUtc),
    lastAuthMethod: normalizeLower(record?.lastAuthMethod),
    lastLoginAtUtc: normalize(record?.lastLoginAtUtc),
    createdAtUtc: normalize(record?.createdAtUtc),
    updatedAtUtc: normalize(record?.updatedAtUtc),
  };
}

function serializeAccountRecord(record) {
  const normalized = normalizeAccountRecord(record);
  return {
    accountId: normalized.accountId,
    username: normalized.username,
    approved: normalized.approved,
    siteRole: normalized.siteRole,
    memberLookup: normalized.memberLookup,
    ...(normalized.password ? { password: normalized.password } : {}),
    ...(normalized.authMethods.length ? { authMethods: normalized.authMethods } : {}),
    ...(normalized.discordUserId ? { discordUserId: normalized.discordUserId } : {}),
    ...(normalized.discordUsername ? { discordUsername: normalized.discordUsername } : {}),
    ...(normalized.discordGlobalName ? { discordGlobalName: normalized.discordGlobalName } : {}),
    ...(normalized.discordAvatar ? { discordAvatar: normalized.discordAvatar } : {}),
    ...(normalized.discordLinkedAtUtc ? { discordLinkedAtUtc: normalized.discordLinkedAtUtc } : {}),
    ...(normalized.lastDiscordLoginAtUtc ? { lastDiscordLoginAtUtc: normalized.lastDiscordLoginAtUtc } : {}),
    ...(normalized.lastAuthMethod ? { lastAuthMethod: normalized.lastAuthMethod } : {}),
    ...(normalized.lastLoginAtUtc ? { lastLoginAtUtc: normalized.lastLoginAtUtc } : {}),
    ...(normalized.createdAtUtc ? { createdAtUtc: normalized.createdAtUtc } : {}),
    ...(normalized.updatedAtUtc ? { updatedAtUtc: normalized.updatedAtUtc } : {}),
  };
}

export function listSiteAccounts() {
  return readJson(USERS_PATH, []).map((record) => normalizeAccountRecord(record));
}

export async function listSiteAccountsAsync() {
  return (await readJsonAsync(USERS_PATH, [])).map((record) => normalizeAccountRecord(record));
}

export function writeSiteAccounts(accounts) {
  writeJson(USERS_PATH, accounts.map((record) => serializeAccountRecord(record)));
}

export function findSiteAccountByUsername(username) {
  const lookup = normalizeLower(username);
  if (!lookup) return null;
  return listSiteAccounts().find((record) => normalizeLower(record.username) === lookup) || null;
}

export async function findSiteAccountByUsernameAsync(username) {
  const lookup = normalizeLower(username);
  if (!lookup) return null;
  return (await listSiteAccountsAsync()).find((record) => normalizeLower(record.username) === lookup) || null;
}

export function findSiteAccountByAccountId(accountId) {
  const lookup = normalizeLower(accountId);
  if (!lookup) return null;
  return listSiteAccounts().find((record) => normalizeLower(record.accountId) === lookup) || null;
}

export async function findSiteAccountByAccountIdAsync(accountId) {
  const lookup = normalizeLower(accountId);
  if (!lookup) return null;
  return (await listSiteAccountsAsync()).find((record) => normalizeLower(record.accountId) === lookup) || null;
}

export function findSiteAccountByDiscordUserId(discordUserId) {
  const lookup = normalize(discordUserId);
  if (!lookup) return null;
  return listSiteAccounts().find((record) => record.discordUserId === lookup) || null;
}

export async function findSiteAccountByDiscordUserIdAsync(discordUserId) {
  const lookup = normalize(discordUserId);
  if (!lookup) return null;
  return (await listSiteAccountsAsync()).find((record) => record.discordUserId === lookup) || null;
}

export function findSiteAccountByMemberResolver(resolveMemberId) {
  if (typeof resolveMemberId !== "function") return null;
  return listSiteAccounts().find((record) => {
    const memberId = resolveMemberId(record);
    return Boolean(memberId);
  }) || null;
}

export function updateSiteAccount(accountIdOrUsername, mutate) {
  const accounts = listSiteAccounts();
  const lookup = normalizeLower(accountIdOrUsername);
  const index = accounts.findIndex((record) => (
    normalizeLower(record.accountId) === lookup || normalizeLower(record.username) === lookup
  ));
  if (index < 0) {
    throw new Error("Account not found.");
  }
  const previous = normalizeAccountRecord(accounts[index]);
  const next = normalizeAccountRecord(typeof mutate === "function" ? mutate(previous) : { ...previous, ...(mutate || {}) });
  accounts[index] = next;
  writeSiteAccounts(accounts);
  return { previous, next };
}

export async function updateSiteAccountAsync(accountIdOrUsername, mutate) {
  const accounts = await listSiteAccountsAsync();
  const lookup = normalizeLower(accountIdOrUsername);
  const index = accounts.findIndex((record) => (
    normalizeLower(record.accountId) === lookup || normalizeLower(record.username) === lookup
  ));
  if (index < 0) {
    throw new Error("Account not found.");
  }
  const previous = normalizeAccountRecord(accounts[index]);
  const next = normalizeAccountRecord(typeof mutate === "function" ? mutate(previous) : { ...previous, ...(mutate || {}) });
  accounts[index] = next;
  await writeJsonAsync(USERS_PATH, accounts.map((record) => serializeAccountRecord(record)));
  return { previous, next };
}

export function createPendingDiscordAccount(discordUser, memberLookup = "") {
  const accounts = listSiteAccounts();
  const now = new Date().toISOString();
  const baseUsername = normalizeLower(discordUser?.username || discordUser?.global_name || `discord_${discordUser?.id || crypto.randomUUID().slice(0, 8)}`)
    .replace(/[^a-z0-9._-]+/g, "_")
    .replace(/^_+|_+$/g, "")
    || `discord_${String(discordUser?.id || "").slice(-8) || crypto.randomUUID().slice(0, 8)}`;

  let username = baseUsername;
  let suffix = 2;
  while (accounts.some((record) => normalizeLower(record.username) === username)) {
    username = `${baseUsername}_${suffix}`;
    suffix += 1;
  }

  const next = normalizeAccountRecord({
    accountId: `acct_${crypto.randomBytes(6).toString("hex")}`,
    username,
    approved: false,
    siteRole: "viewer",
    memberLookup: normalize(memberLookup),
    authMethods: ["discord"],
    discordUserId: normalize(discordUser?.id),
    discordUsername: normalize(discordUser?.username),
    discordGlobalName: normalize(discordUser?.global_name),
    discordAvatar: normalize(discordUser?.avatar),
    lastDiscordLoginAtUtc: now,
    lastAuthMethod: "discord",
    lastLoginAtUtc: now,
    createdAtUtc: now,
    updatedAtUtc: now,
  });
  accounts.push(next);
  writeSiteAccounts(accounts);
  return next;
}

export async function createPendingDiscordAccountAsync(discordUser, memberLookup = "") {
  const accounts = await listSiteAccountsAsync();
  const now = new Date().toISOString();
  const baseUsername = normalizeLower(discordUser?.username || discordUser?.global_name || `discord_${discordUser?.id || crypto.randomUUID().slice(0, 8)}`)
    .replace(/[^a-z0-9._-]+/g, "_")
    .replace(/^_+|_+$/g, "")
    || `discord_${String(discordUser?.id || "").slice(-8) || crypto.randomUUID().slice(0, 8)}`;

  let username = baseUsername;
  let suffix = 2;
  while (accounts.some((record) => normalizeLower(record.username) === username)) {
    username = `${baseUsername}_${suffix}`;
    suffix += 1;
  }

  const next = normalizeAccountRecord({
    accountId: `acct_${crypto.randomBytes(6).toString("hex")}`,
    username,
    approved: false,
    siteRole: "viewer",
    memberLookup: normalize(memberLookup),
    authMethods: ["discord"],
    discordUserId: normalize(discordUser?.id),
    discordUsername: normalize(discordUser?.username),
    discordGlobalName: normalize(discordUser?.global_name),
    discordAvatar: normalize(discordUser?.avatar),
    lastDiscordLoginAtUtc: now,
    lastAuthMethod: "discord",
    lastLoginAtUtc: now,
    createdAtUtc: now,
    updatedAtUtc: now,
  });
  accounts.push(next);
  await writeJsonAsync(USERS_PATH, accounts.map((record) => serializeAccountRecord(record)));
  return next;
}
