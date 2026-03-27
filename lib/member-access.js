import { appConfig } from "./config.js";
import { readJson, readJsonAsync } from "./repo-store.js";

function normalize(value) {
  return String(value || "").trim().toLowerCase();
}

function loadDiscordLinks() {
  return readJson("data/personnel/discord-links.json", {}) || {};
}

async function loadDiscordLinksAsync() {
  return await readJsonAsync("data/personnel/discord-links.json", {}) || {};
}

function loadMembers() {
  return readJson("data/personnel/members.json", []) || [];
}

async function loadMembersAsync() {
  return await readJsonAsync("data/personnel/members.json", []) || [];
}

function loadMembersById() {
  return new Map(loadMembers().map((member) => [member.memberId, member]));
}

async function loadMembersByIdAsync() {
  return new Map((await loadMembersAsync()).map((member) => [member.memberId, member]));
}

export function getMemberById(memberId) {
  return loadMembersById().get(String(memberId || "").trim()) || null;
}

export async function getMemberByIdAsync(memberId) {
  return (await loadMembersByIdAsync()).get(String(memberId || "").trim()) || null;
}

function getMemberByLinkedKey(candidateKeys) {
  const discordLinks = loadDiscordLinks();
  const membersById = loadMembersById();
  for (const key of candidateKeys) {
    if (!key) continue;
    const memberId = discordLinks[key];
    if (memberId && membersById.has(memberId)) {
      return membersById.get(memberId);
    }
  }
  return null;
}

async function getMemberByLinkedKeyAsync(candidateKeys) {
  const discordLinks = await loadDiscordLinksAsync();
  const membersById = await loadMembersByIdAsync();
  for (const key of candidateKeys) {
    if (!key) continue;
    const memberId = discordLinks[key];
    if (memberId && membersById.has(memberId)) {
      return membersById.get(memberId);
    }
  }
  return null;
}

function getMemberByAlias(candidateKeys) {
  const members = loadMembers();
  for (const member of members) {
    const aliases = member.aliases || {};
    const aliasKeys = [
      normalize(aliases.discordUserId),
      normalize(aliases.discordUsername),
      normalize(aliases.serverName),
      normalize(aliases.legacyName),
    ];
    if (candidateKeys.some((key) => key && aliasKeys.includes(key))) {
      return member;
    }
  }
  return null;
}

async function getMemberByAliasAsync(candidateKeys) {
  const members = await loadMembersAsync();
  for (const member of members) {
    const aliases = member.aliases || {};
    const aliasKeys = [
      normalize(aliases.discordUserId),
      normalize(aliases.discordUsername),
      normalize(aliases.serverName),
      normalize(aliases.legacyName),
    ];
    if (candidateKeys.some((key) => key && aliasKeys.includes(key))) {
      return member;
    }
  }
  return null;
}

function getAccessLevel(member, discordUserId) {
  if (!member) {
    return "none";
  }

  if (appConfig.adminIds.includes(discordUserId)) {
    return "admin";
  }

  const rank = String(member.profile?.rank || "").toUpperCase();

  if (rank.startsWith("OF-") || rank.startsWith("GEN")) {
    return "staff";
  }

  return "member";
}

export function resolveMemberAccessByKeys(candidateKeys, adminKey = "") {
  const normalizedKeys = Array.isArray(candidateKeys) ? candidateKeys.map((value) => normalize(value)) : [];
  const member = getMemberByLinkedKey(normalizedKeys) || getMemberByAlias(normalizedKeys);
  const level = getAccessLevel(member, adminKey);

  return {
    linked: Boolean(member),
    member,
    level,
    adminOverride: appConfig.adminIds.includes(adminKey),
  };
}

export function resolveMemberAccessByLookup(lookup) {
  const directMember = getMemberById(lookup);
  if (directMember) {
    return {
      linked: true,
      member: directMember,
      level: getAccessLevel(directMember, ""),
      adminOverride: false,
    };
  }

  return resolveMemberAccessByKeys([lookup], normalize(lookup));
}

export async function resolveMemberAccessByLookupAsync(lookup) {
  const directMember = await getMemberByIdAsync(lookup);
  if (directMember) {
    return {
      linked: true,
      member: directMember,
      level: getAccessLevel(directMember, ""),
      adminOverride: false,
    };
  }

  return resolveMemberAccessByKeysAsync([lookup], normalize(lookup));
}

export function resolveMemberAccessByUsername(username) {
  return resolveMemberAccessByLookup(username);
}

export async function resolveMemberAccessByUsernameAsync(username) {
  return resolveMemberAccessByLookupAsync(username);
}

export function resolveMemberAccess(discordUser) {
  const username = discordUser.discriminator && discordUser.discriminator !== "0"
    ? `${discordUser.username}#${discordUser.discriminator}`
    : discordUser.username;

  return resolveMemberAccessByKeys([
    discordUser.id,
    discordUser.username,
    discordUser.global_name,
    username,
  ], discordUser.id);
}

export async function resolveMemberAccessByKeysAsync(candidateKeys, adminKey = "") {
  const normalizedKeys = Array.isArray(candidateKeys) ? candidateKeys.map((value) => normalize(value)) : [];
  const member = await getMemberByLinkedKeyAsync(normalizedKeys) || await getMemberByAliasAsync(normalizedKeys);
  const level = getAccessLevel(member, adminKey);

  return {
    linked: Boolean(member),
    member,
    level,
    adminOverride: appConfig.adminIds.includes(adminKey),
  };
}

export async function resolveMemberAccessAsync(discordUser) {
  const username = discordUser.discriminator && discordUser.discriminator !== "0"
    ? `${discordUser.username}#${discordUser.discriminator}`
    : discordUser.username;

  return resolveMemberAccessByKeysAsync([
    discordUser.id,
    discordUser.username,
    discordUser.global_name,
    username,
  ], discordUser.id);
}
