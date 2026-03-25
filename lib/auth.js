import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { SignJWT, jwtVerify } from "jose";
import { appConfig, requireEnv } from "./config";
import { getMemberById, resolveMemberAccessByUsername } from "./member-access";
import { findLocalUser } from "./local-auth";
import { hasCapability, resolveSiteRole } from "./permissions";

export const SESSION_COOKIE_NAME = "abwehr_session_v2";

function getSessionSecretKey() {
  return new TextEncoder().encode(requireEnv("SESSION_SECRET", appConfig.sessionSecret));
}

export async function createSessionToken(payload) {
  return new SignJWT(payload)
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime("7d")
    .sign(getSessionSecretKey());
}

export async function getSession() {
  const cookieStore = await cookies();
  const token =
    cookieStore.get(SESSION_COOKIE_NAME)?.value ||
    cookieStore.get("abwehr_session")?.value;

  if (!token) {
    return null;
  }

  try {
    const { payload } = await jwtVerify(token, getSessionSecretKey());
    const identityUsername = String(payload?.identity?.username || "").trim();
    const liveUser = identityUsername ? findLocalUser(identityUsername) : null;
    const memberResolution = liveUser ? resolveMemberAccessByUsername(liveUser.memberLookup || liveUser.username) : null;
    const member = memberResolution?.member || (payload?.memberId ? getMemberById(payload.memberId) : null);
    const accessSource = {
      ...(payload?.access || {}),
      approved: liveUser ? Boolean(liveUser.approved) : Boolean(payload?.access?.approved),
      siteRole: liveUser?.siteRole || payload?.access?.siteRole || "",
      linked: memberResolution ? Boolean(memberResolution.linked) : Boolean(member) && Boolean(payload?.access?.linked),
      level: memberResolution?.level || payload?.access?.level || "",
      adminOverride: memberResolution ? Boolean(memberResolution.adminOverride) : Boolean(payload?.access?.adminOverride),
    };
    return {
      ...payload,
      member,
      access: {
        ...accessSource,
        linked: Boolean(member) && Boolean(accessSource.linked),
        role: resolveSiteRole({ access: accessSource }),
      },
    };
  } catch {
    return null;
  }
}

export async function requireSession() {
  const session = await getSession();

  if (!session?.access?.approved || !session?.access?.linked) {
    redirect("/unauthorized");
  }

  return session;
}

export async function requireCapabilitySession(capability) {
  const session = await requireSession();
  if (!hasCapability(session, capability)) {
    redirect("/unauthorized");
  }
  return session;
}

function isLocalRequestUrl(requestUrl) {
  try {
    const url = typeof requestUrl === "string" ? new URL(requestUrl) : requestUrl instanceof URL ? requestUrl : null;
    const hostname = String(url?.hostname || "").trim().toLowerCase();
    return hostname === "localhost" || hostname === "127.0.0.1";
  } catch {
    return false;
  }
}

function shouldUseSecureCookies(requestUrl) {
  if (process.env.ABWEHR_COOKIE_SECURE === "1") return true;
  if (process.env.ABWEHR_COOKIE_SECURE === "0") return false;
  try {
    const url = typeof requestUrl === "string" ? new URL(requestUrl) : requestUrl instanceof URL ? requestUrl : null;
    if (url?.protocol === "http:") return false;
  } catch {
    // Fall back to host-based checks below.
  }
  if (isLocalRequestUrl(requestUrl)) return false;
  return process.env.NODE_ENV === "production";
}

export function getCookieOptions(requestUrl) {
  return {
    httpOnly: true,
    sameSite: "lax",
    secure: shouldUseSecureCookies(requestUrl),
    path: "/",
    maxAge: 60 * 60 * 24 * 7,
  };
}

export function clearSessionCookie(requestUrl) {
  return {
    httpOnly: true,
    sameSite: "lax",
    secure: shouldUseSecureCookies(requestUrl),
    path: "/",
    maxAge: 0,
  };
}
