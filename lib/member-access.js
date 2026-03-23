import fs from "node:fs";
import path from "node:path";
import { appConfig } from "./config";

const projectRoot = process.cwd();
const repoRoot =
  path.basename(projectRoot) === "abwehr-site" ? path.resolve(projectRoot, "../..") : projectRoot;

function loadJson(relativePath) {
  return JSON.parse(fs.readFileSync(path.join(repoRoot, relativePath), "utf8"));
}

function normalize(value) {
  return String(value || "").trim().toLowerCase();
}

const discordLinks = loadJson("data/personnel/discord-links.json");
const members = loadJson("data/personnel/members.json");
const membersById = new Map(members.map((member) => [member.memberId, member]));

function getMemberByLinkedKey(candidateKeys) {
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

export function resolveMemberAccessByUsername(username) {
  const adminKey = normalize(username);
  return resolveMemberAccessByKeys([username], adminKey);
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
