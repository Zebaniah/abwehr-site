import { NextResponse } from "next/server.js";
import { createSessionPayload, createSessionToken, getCookieOptions, SESSION_COOKIE_NAME } from "../../../../lib/auth.js";
import { findLocalUserAsync, sanitizeLoginUsername, verifyLocalPassword } from "../../../../lib/local-auth.js";
import { resolveMemberAccessByLookupAsync } from "../../../../lib/member-access.js";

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

  const user = await findLocalUserAsync(username);
  if (!user || !verifyLocalPassword(user, password)) {
    return redirectWithError(request, "invalid");
  }

  if (!user.approved) {
    return redirectWithError(request, "pending");
  }

  const memberResolution = await resolveMemberAccessByLookupAsync(user.memberLookup || user.username);
  const sessionPayload = createSessionPayload({
    account: {
      ...user,
      lastAuthMethod: "local",
      lastLoginAtUtc: new Date().toISOString(),
      updatedAtUtc: new Date().toISOString(),
    },
    authMethod: "local",
    memberResolution,
  });

  const url = new URL(memberResolution.linked ? "/intel" : "/unauthorized", request.url);
  const response = NextResponse.redirect(url, 303);

  response.cookies.set(SESSION_COOKIE_NAME, await createSessionToken(sessionPayload), getCookieOptions(request));
  return response;
}
