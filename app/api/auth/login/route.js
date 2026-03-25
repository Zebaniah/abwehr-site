import { NextResponse } from "next/server";
import { createSessionToken, getCookieOptions, SESSION_COOKIE_NAME } from "../../../../lib/auth";
import { findLocalUser, sanitizeLoginUsername, verifyLocalPassword } from "../../../../lib/local-auth";
import { resolveMemberAccessByUsername } from "../../../../lib/member-access";
import { resolveSiteRole } from "../../../../lib/permissions";

function redirectWithError(request, code) {
  const url = new URL("/login", request.url);
  if (code) url.searchParams.set("error", code);
  return NextResponse.redirect(url, 303);
}

export async function GET(request) {
  return NextResponse.redirect(new URL("/login", request.url), 303);
}

export async function POST(request) {
  const formData = await request.formData();
  const username = sanitizeLoginUsername(formData.get("username"));
  const password = String(formData.get("password") || "");

  const user = findLocalUser(username);
  if (!user || !verifyLocalPassword(user, password)) {
    return redirectWithError(request, "invalid");
  }

  if (!user.approved) {
    return redirectWithError(request, "pending");
  }

  const memberResolution = resolveMemberAccessByUsername(user.memberLookup || user.username);
  const provisionalAccess = {
    level: memberResolution.level,
    linked: memberResolution.linked,
    approved: Boolean(user.approved),
    adminOverride: memberResolution.adminOverride,
    siteRole: user.siteRole || "",
  };
  const sessionPayload = {
    identity: {
      username: user.username,
      loginType: "local",
    },
    memberId: memberResolution.member?.memberId || "",
    access: {
      ...provisionalAccess,
      role: resolveSiteRole({ access: provisionalAccess }),
    },
  };

  const url = new URL(memberResolution.linked ? "/intel" : "/unauthorized", request.url);
  const response = NextResponse.redirect(url, 303);

  response.cookies.set(SESSION_COOKIE_NAME, await createSessionToken(sessionPayload), getCookieOptions(request.url));
  return response;
}
