import crypto from "node:crypto";
import { appConfig, requireEnv } from "./config.js";
import {
  createPendingDiscordAccount,
  createPendingDiscordAccountAsync,
  findSiteAccountByDiscordUserId,
  findSiteAccountByDiscordUserIdAsync,
  listSiteAccounts,
  listSiteAccountsAsync,
  updateSiteAccount,
  updateSiteAccountAsync,
} from "./site-accounts.js";
import { resolveMemberAccess, resolveMemberAccessAsync, resolveMemberAccessByLookupAsync } from "./member-access.js";

export const DISCORD_OAUTH_STATE_COOKIE = "abwehr_discord_oauth_state";

function normalize(value) {
  return String(value || "").trim();
}

function normalizeLower(value) {
  return normalize(value).toLowerCase();
}

export function getDiscordOAuthConfig() {
  return {
    clientId: requireEnv("DISCORD_CLIENT_ID", appConfig.discordClientId),
    clientSecret: requireEnv("DISCORD_CLIENT_SECRET", appConfig.discordClientSecret),
    redirectUri: appConfig.discordOAuthRedirectUri,
  };
}

export function getDiscordOAuthRedirectUri(request) {
  if (appConfig.discordOAuthRedirectUri) {
    return appConfig.discordOAuthRedirectUri;
  }
  if (!request?.url) {
    return requireEnv("DISCORD_OAUTH_REDIRECT_URI", "");
  }
  return new URL("/api/auth/callback/discord", request.url).toString();
}

export function createDiscordOAuthState() {
  return crypto.randomBytes(18).toString("hex");
}

export function buildDiscordAuthorizeUrl(state, request) {
  const config = getDiscordOAuthConfig();
  const url = new URL("https://discord.com/oauth2/authorize");
  url.searchParams.set("client_id", config.clientId);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("redirect_uri", getDiscordOAuthRedirectUri(request));
  url.searchParams.set("scope", "identify");
  url.searchParams.set("prompt", "consent");
  url.searchParams.set("state", state);
  return url.toString();
}

export async function exchangeDiscordCode(code, request, fetchImpl = fetch) {
  const config = getDiscordOAuthConfig();
  const body = new URLSearchParams({
    client_id: config.clientId,
    client_secret: config.clientSecret,
    grant_type: "authorization_code",
    code: normalize(code),
    redirect_uri: getDiscordOAuthRedirectUri(request),
  });

  const response = await fetchImpl("https://discord.com/api/oauth2/token", {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body,
  });

  if (!response.ok) {
    throw new Error("Discord token exchange failed.");
  }

  return response.json();
}

export async function fetchDiscordIdentity(accessToken, fetchImpl = fetch) {
  const response = await fetchImpl("https://discord.com/api/users/@me", {
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });

  if (!response.ok) {
    throw new Error("Discord identity fetch failed.");
  }

  return response.json();
}

function resolveAccountMemberId(account) {
  if (!account?.memberLookup) return "";
  const resolution = resolveMemberAccess({ id: account.discordUserId, username: account.memberLookup, global_name: account.memberLookup, discriminator: "0" });
  if (resolution?.member?.memberId) return resolution.member.memberId;
  return "";
}

function findAccountByResolvedMember(memberId) {
  const lookup = normalizeLower(memberId);
  if (!lookup) return null;
  return listSiteAccounts().find((account) => {
    if (normalizeLower(account.memberLookup) === lookup) return true;
    return normalizeLower(resolveAccountMemberId(account)) === lookup;
  }) || null;
}

async function findAccountByResolvedMemberAsync(memberId) {
  const lookup = normalizeLower(memberId);
  if (!lookup) return null;
  const accounts = await listSiteAccountsAsync();
  for (const account of accounts) {
    if (normalizeLower(account.memberLookup) === lookup) return account;
    if (account.memberLookup) {
      const resolution = await resolveMemberAccessByLookupAsync(account.memberLookup);
      if (normalizeLower(resolution?.member?.memberId) === lookup) {
        return account;
      }
    }
  }
  return null;
}

export function resolveDiscordAccount(discordUser) {
  const direct = findSiteAccountByDiscordUserId(discordUser?.id);
  if (direct) {
    const now = new Date().toISOString();
    const result = updateSiteAccount(direct.accountId, (current) => ({
      ...current,
      authMethods: Array.from(new Set([...(current.authMethods || []), "discord"])),
      discordUserId: normalize(discordUser?.id),
      discordUsername: normalize(discordUser?.username),
      discordGlobalName: normalize(discordUser?.global_name),
      discordAvatar: normalize(discordUser?.avatar),
      discordLinkedAtUtc: current.discordLinkedAtUtc || now,
      lastDiscordLoginAtUtc: now,
      lastAuthMethod: "discord",
      lastLoginAtUtc: now,
      updatedAtUtc: now,
    }));
    return {
      account: result.next,
      memberResolution: resolveMemberAccess(discordUser),
      created: false,
      matchedBy: "discord_user_id",
    };
  }

  const memberResolution = resolveMemberAccess(discordUser);
  if (memberResolution?.member?.memberId) {
    const linked = findAccountByResolvedMember(memberResolution.member.memberId);
    if (linked) {
      const now = new Date().toISOString();
      const result = updateSiteAccount(linked.accountId, (current) => ({
        ...current,
        authMethods: Array.from(new Set([...(current.authMethods || []), "discord"])),
        discordUserId: normalize(discordUser?.id),
        discordUsername: normalize(discordUser?.username),
        discordGlobalName: normalize(discordUser?.global_name),
        discordAvatar: normalize(discordUser?.avatar),
        discordLinkedAtUtc: current.discordLinkedAtUtc || now,
        lastDiscordLoginAtUtc: now,
        lastAuthMethod: "discord",
        lastLoginAtUtc: now,
        updatedAtUtc: now,
      }));
      return { account: result.next, memberResolution, created: false, matchedBy: "member_link" };
    }

    const created = createPendingDiscordAccount(discordUser, memberResolution.member.memberId);
    return { account: created, memberResolution, created: true, matchedBy: "pending_member_link" };
  }

  const created = createPendingDiscordAccount(discordUser, "");
  return { account: created, memberResolution, created: true, matchedBy: "pending_unlinked" };
}

export async function resolveDiscordAccountAsync(discordUser) {
  const direct = await findSiteAccountByDiscordUserIdAsync(discordUser?.id);
  if (direct) {
    const now = new Date().toISOString();
    const result = await updateSiteAccountAsync(direct.accountId, (current) => ({
      ...current,
      authMethods: Array.from(new Set([...(current.authMethods || []), "discord"])),
      discordUserId: normalize(discordUser?.id),
      discordUsername: normalize(discordUser?.username),
      discordGlobalName: normalize(discordUser?.global_name),
      discordAvatar: normalize(discordUser?.avatar),
      discordLinkedAtUtc: current.discordLinkedAtUtc || now,
      lastDiscordLoginAtUtc: now,
      lastAuthMethod: "discord",
      lastLoginAtUtc: now,
      updatedAtUtc: now,
    }));
    return {
      account: result.next,
      memberResolution: await resolveMemberAccessAsync(discordUser),
      created: false,
      matchedBy: "discord_user_id",
    };
  }

  const memberResolution = await resolveMemberAccessAsync(discordUser);
  if (memberResolution?.member?.memberId) {
    const linked = await findAccountByResolvedMemberAsync(memberResolution.member.memberId);
    if (linked) {
      const now = new Date().toISOString();
      const result = await updateSiteAccountAsync(linked.accountId, (current) => ({
        ...current,
        authMethods: Array.from(new Set([...(current.authMethods || []), "discord"])),
        discordUserId: normalize(discordUser?.id),
        discordUsername: normalize(discordUser?.username),
        discordGlobalName: normalize(discordUser?.global_name),
        discordAvatar: normalize(discordUser?.avatar),
        discordLinkedAtUtc: current.discordLinkedAtUtc || now,
        lastDiscordLoginAtUtc: now,
        lastAuthMethod: "discord",
        lastLoginAtUtc: now,
        updatedAtUtc: now,
      }));
      return { account: result.next, memberResolution, created: false, matchedBy: "member_link" };
    }

    const created = await createPendingDiscordAccountAsync(discordUser, memberResolution.member.memberId);
    return { account: created, memberResolution, created: true, matchedBy: "pending_member_link" };
  }

  const created = await createPendingDiscordAccountAsync(discordUser, "");
  return { account: created, memberResolution, created: true, matchedBy: "pending_unlinked" };
}
