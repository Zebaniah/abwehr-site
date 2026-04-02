import { cookies } from "next/headers.js";
import { redirect } from "next/navigation.js";
import { NextResponse } from "next/server.js";
import { SignJWT, jwtVerify } from "jose";
import { appConfig, requireEnv } from "./config.js";
import {
  getMemberById,
  getMemberByIdAsync,
  resolveMemberAccess,
  resolveMemberAccessAsync,
  resolveMemberAccessByLookup,
  resolveMemberAccessByLookupAsync,
} from "./member-access.js";
import { hasCapability, resolveSiteRole } from "./permissions.js";
import {
  SESSION_COOKIE_NAME as ACCOUNT_SESSION_COOKIE_NAME,
} from "./site-accounts.js";
import {
  findSiteAccountByAccountId,
  findSiteAccountByAccountIdAsync,
  findSiteAccountByDiscordUserId,
  findSiteAccountByDiscordUserIdAsync,
  findSiteAccountByUsername,
  findSiteAccountByUsernameAsync,
  normalizeAccountRecord,
} from "./site-accounts.js";

export const SESSION_COOKIE_NAME = ACCOUNT_SESSION_COOKIE_NAME;
const LEGACY_SESSION_COOKIE_NAMES = ["abwehr_session_v2"];
const SESSION_MAX_AGE_SECONDS = 60 * 60 * 24 * 30;

function getSessionSecretKey() {
  return new TextEncoder().encode(requireEnv("SESSION_SECRET", appConfig.sessionSecret));
}

export async function createSessionToken(payload) {
  return new SignJWT(payload)
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime(`${SESSION_MAX_AGE_SECONDS}s`)
    .sign(getSessionSecretKey());
}

async function decodeSessionToken(token) {
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, getSessionSecretKey());
    return payload || null;
  } catch {
    return null;
  }
}

function resolveLiveAccount(payload) {
  const accountId = String(payload?.siteAccountId || "").trim();
  const username = String(payload?.identity?.username || "").trim();
  const discordUserId =
    String(payload?.discordUserId || payload?.identity?.discordUserId || "").trim();

  return (
    (accountId ? findSiteAccountByAccountId(accountId) : null) ||
    (username ? findSiteAccountByUsername(username) : null) ||
    (discordUserId ? findSiteAccountByDiscordUserId(discordUserId) : null) ||
    null
  );
}

async function resolveLiveAccountAsync(payload) {
  const accountId = String(payload?.siteAccountId || "").trim();
  const username = String(payload?.identity?.username || "").trim();
  const discordUserId =
    String(payload?.discordUserId || payload?.identity?.discordUserId || "").trim();

  return (
    (accountId ? await findSiteAccountByAccountIdAsync(accountId) : null) ||
    (username ? await findSiteAccountByUsernameAsync(username) : null) ||
    (discordUserId ? await findSiteAccountByDiscordUserIdAsync(discordUserId) : null) ||
    null
  );
}

function resolveAccountMemberAccess(account, payload) {
  const lookup = String(account?.memberLookup || payload?.memberId || account?.username || "").trim();
  if (lookup) {
    return resolveMemberAccessByLookup(lookup);
  }

  const discordUserId = String(account?.discordUserId || payload?.discordUserId || payload?.identity?.discordUserId || "").trim();
  const discordUsername = String(account?.discordUsername || payload?.identity?.discordUsername || "").trim();
  const discordGlobalName = String(account?.discordGlobalName || payload?.identity?.discordGlobalName || "").trim();
  if (discordUserId || discordUsername || discordGlobalName) {
    return resolveMemberAccess({
      id: discordUserId,
      username: discordUsername || discordGlobalName,
      global_name: discordGlobalName || discordUsername,
      discriminator: "0",
    });
  }

  return {
    linked: false,
    member: payload?.memberId ? getMemberById(payload.memberId) : null,
    level: String(payload?.access?.level || "").trim(),
    adminOverride: Boolean(payload?.access?.adminOverride),
  };
}

async function resolveAccountMemberAccessAsync(account, payload) {
  const lookup = String(account?.memberLookup || payload?.memberId || account?.username || "").trim();
  if (lookup) {
    return await resolveMemberAccessByLookupAsync(lookup);
  }

  const discordUserId = String(account?.discordUserId || payload?.discordUserId || payload?.identity?.discordUserId || "").trim();
  const discordUsername = String(account?.discordUsername || payload?.identity?.discordUsername || "").trim();
  const discordGlobalName = String(account?.discordGlobalName || payload?.identity?.discordGlobalName || "").trim();
  if (discordUserId || discordUsername || discordGlobalName) {
    return await resolveMemberAccessAsync({
      id: discordUserId,
      username: discordUsername || discordGlobalName,
      global_name: discordGlobalName || discordUsername,
      discriminator: "0",
    });
  }

  return {
    linked: false,
    member: payload?.memberId ? await getMemberByIdAsync(payload.memberId) : null,
    level: String(payload?.access?.level || "").trim(),
    adminOverride: Boolean(payload?.access?.adminOverride),
  };
}

export function createSessionPayload({ account, authMethod, memberResolution, discordUser }) {
  const normalizedAccount = normalizeAccountRecord(account);
  const resolvedMember = memberResolution?.member || getMemberById(normalizedAccount.memberLookup) || null;
  const access = {
    approved: Boolean(normalizedAccount.approved),
    linked: Boolean(memberResolution?.linked && resolvedMember),
    level: memberResolution?.level || "none",
    adminOverride: Boolean(memberResolution?.adminOverride),
    siteRole: normalizedAccount.siteRole || "",
  };

  return {
    authMethod: String(authMethod || normalizedAccount.lastAuthMethod || "local").trim().toLowerCase(),
    siteAccountId: normalizedAccount.accountId,
    memberId: resolvedMember?.memberId || "",
    discordUserId: normalizedAccount.discordUserId || String(discordUser?.id || "").trim(),
    identity: {
      username: normalizedAccount.username,
      displayName:
        String(discordUser?.global_name || "").trim() ||
        normalizedAccount.discordGlobalName ||
        String(discordUser?.username || "").trim() ||
        normalizedAccount.discordUsername ||
        normalizedAccount.username,
      authMethod: String(authMethod || normalizedAccount.lastAuthMethod || "local").trim().toLowerCase(),
      discordUserId: normalizedAccount.discordUserId || String(discordUser?.id || "").trim(),
      discordUsername: normalizedAccount.discordUsername || String(discordUser?.username || "").trim(),
      discordGlobalName: normalizedAccount.discordGlobalName || String(discordUser?.global_name || "").trim(),
      usernameSnapshot: normalizedAccount.username,
    },
    access: {
      ...access,
      roleSource: normalizedAccount.siteRole ? "site_account" : (access.level || "none"),
      role: resolveSiteRole({ access }),
    },
  };
}

export async function getSession() {
  const cookieStore = await cookies();
  const token =
    cookieStore.get(SESSION_COOKIE_NAME)?.value ||
    LEGACY_SESSION_COOKIE_NAMES
      .map((name) => cookieStore.get(name)?.value)
      .find(Boolean);

  if (!token) {
    return null;
  }

  try {
    const { payload } = await jwtVerify(token, getSessionSecretKey());
    const account = await resolveLiveAccountAsync(payload);
    if (!account) return null;
    const memberResolution = await resolveAccountMemberAccessAsync(account, payload);
    const nextPayload = createSessionPayload({
      account,
      authMethod: payload?.authMethod || payload?.identity?.authMethod || account.lastAuthMethod || "local",
      memberResolution,
      discordUser: {
        id: account.discordUserId || payload?.discordUserId || payload?.identity?.discordUserId || "",
        username: account.discordUsername || payload?.identity?.discordUsername || "",
        global_name: account.discordGlobalName || payload?.identity?.discordGlobalName || "",
      },
    });
    return {
      ...nextPayload,
      member: memberResolution?.member || null,
      siteAccount: account,
      auth: {
        method: nextPayload.authMethod,
        siteAccountId: nextPayload.siteAccountId,
      },
    };
  } catch {
    return null;
  }
}

export async function getSessionPreview() {
  const cookieStore = await cookies();
  const token =
    cookieStore.get(SESSION_COOKIE_NAME)?.value ||
    LEGACY_SESSION_COOKIE_NAMES
      .map((name) => cookieStore.get(name)?.value)
      .find(Boolean);
  const payload = await decodeSessionToken(token);
  if (!payload) return null;
  return {
    authMethod: payload?.authMethod || payload?.identity?.authMethod || "local",
    identity: {
      username: payload?.identity?.username || "",
      displayName: payload?.identity?.displayName || payload?.identity?.username || "",
    },
    access: {
      ...payload?.access,
      role: resolveSiteRole({ access: payload?.access || {} }),
    },
    member: payload?.memberId ? { memberId: payload.memberId } : null,
  };
}

function isApprovedLinkedSession(session) {
  return Boolean(session?.access?.approved && session?.access?.linked);
}

export function getPageAuthRedirect(session, capability = null) {
  if (capability && hasCapability({ access: { role: "public" } }, capability)) return null;
  if (!session) return "/login";
  if (!isApprovedLinkedSession(session)) return "/unauthorized";
  if (capability && !hasCapability(session, capability)) return "/unauthorized";
  return null;
}

export function getApiAuthStatus(session, capability = null, options = {}) {
  const forbiddenStatus = Number(options?.forbiddenStatus || 403);
  if (capability && hasCapability({ access: { role: "public" } }, capability)) {
    return { ok: true, status: 200, error: "", code: "ok" };
  }
  if (!session) {
    return { ok: false, status: 401, error: "Authentication required.", code: "auth_required" };
  }
  if (!isApprovedLinkedSession(session)) {
    return { ok: false, status: forbiddenStatus, error: "Forbidden.", code: "forbidden" };
  }
  if (capability && !hasCapability(session, capability)) {
    return { ok: false, status: forbiddenStatus, error: "Forbidden.", code: "forbidden" };
  }
  return { ok: true, status: 200, error: "", code: "ok" };
}

export async function requireSession() {
  const session = await getSession();
  const redirectPath = getPageAuthRedirect(session);
  if (redirectPath) {
    redirect(redirectPath);
  }
  return session;
}

export async function requireCapabilitySession(capability) {
  const session = await requireSession();
  const redirectPath = getPageAuthRedirect(session, capability);
  if (redirectPath) {
    redirect(redirectPath);
  }
  return session;
}

function getRequestUrl(requestLike) {
  if (typeof requestLike === "string" || requestLike instanceof URL) {
    return requestLike;
  }
  return requestLike?.nextUrl || requestLike?.url || null;
}

function getForwardedProto(requestLike) {
  try {
    return String(requestLike?.headers?.get?.("x-forwarded-proto") || "").trim().toLowerCase();
  } catch {
    return "";
  }
}

function isLocalRequestUrl(requestLike) {
  try {
    const requestUrl = getRequestUrl(requestLike);
    const url = typeof requestUrl === "string" ? new URL(requestUrl) : requestUrl instanceof URL ? requestUrl : null;
    const hostname = String(url?.hostname || "").trim().toLowerCase();
    return hostname === "localhost" || hostname === "127.0.0.1";
  } catch {
    return false;
  }
}

function shouldUseSecureCookies(requestLike) {
  if (process.env.ABWEHR_COOKIE_SECURE === "1") return true;
  if (process.env.ABWEHR_COOKIE_SECURE === "0") return false;
  if (getForwardedProto(requestLike) === "https") return true;
  try {
    const requestUrl = getRequestUrl(requestLike);
    const url = typeof requestUrl === "string" ? new URL(requestUrl) : requestUrl instanceof URL ? requestUrl : null;
    if (url?.protocol === "http:") return false;
  } catch {
    // Fall back to host-based checks below.
  }
  if (isLocalRequestUrl(requestLike)) return false;
  return process.env.NODE_ENV === "production";
}

export function getCookieOptions(requestLike) {
  return {
    httpOnly: true,
    sameSite: "lax",
    secure: shouldUseSecureCookies(requestLike),
    path: "/",
    maxAge: SESSION_MAX_AGE_SECONDS,
  };
}

export function clearSessionCookie(requestLike) {
  return {
    httpOnly: true,
    sameSite: "lax",
    secure: shouldUseSecureCookies(requestLike),
    path: "/",
    maxAge: 0,
  };
}

export function createAuthJsonResponse(status, error, code) {
  return NextResponse.json(code ? { error, code } : { error }, { status });
}

export async function requireApiSession(capability = null, options = {}) {
  const session = await getSession();
  const authStatus = getApiAuthStatus(session, capability, options);
  if (!authStatus.ok) {
    return {
      session: null,
      response: createAuthJsonResponse(authStatus.status, authStatus.error, authStatus.code),
    };
  }
  return { session, response: null };
}

export function getPostLoginPath(sessionLike) {
  if (!sessionLike?.access?.approved || !sessionLike?.access?.linked) return "/unauthorized";
  if (hasCapability(sessionLike, "view_admin")) return "/intel";
  if (hasCapability(sessionLike, "view_intel")) return "/intel";
  if (hasCapability(sessionLike, "view_pilot_summary")) return "/intel/summary";
  if (hasCapability(sessionLike, "view_public_map")) return "/map";
  return "/unauthorized";
}
