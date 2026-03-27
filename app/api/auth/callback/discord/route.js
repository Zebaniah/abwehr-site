import { NextResponse } from "next/server.js";
import {
  createSessionPayload,
  createSessionToken,
  getCookieOptions,
  clearSessionCookie,
  SESSION_COOKIE_NAME,
} from "../../../../../lib/auth.js";
import {
  DISCORD_OAUTH_STATE_COOKIE,
  exchangeDiscordCode,
  fetchDiscordIdentity,
  resolveDiscordAccountAsync,
} from "../../../../../lib/discord-auth.js";

function readCookieValue(request, name) {
  const cookieHeader = String(request.headers.get("cookie") || "");
  for (const pair of cookieHeader.split(";")) {
    const [rawName, ...rest] = pair.trim().split("=");
    if (rawName === name) {
      return decodeURIComponent(rest.join("="));
    }
  }
  return "";
}

function redirectWithAuthError(request, code) {
  const url = new URL("/login", request.url);
  if (code) url.searchParams.set("error", code);
  const response = NextResponse.redirect(url, 303);
  response.cookies.set(DISCORD_OAUTH_STATE_COOKIE, "", clearSessionCookie(request));
  return response;
}

export async function GET(request) {
  const url = new URL(request.url);
  const code = String(url.searchParams.get("code") || "").trim();
  const state = String(url.searchParams.get("state") || "").trim();
  const stateCookie = readCookieValue(request, DISCORD_OAUTH_STATE_COOKIE);

  if (!code || !state || !stateCookie || state !== stateCookie) {
    return redirectWithAuthError(request, "discord_state");
  }

  try {
    const token = await exchangeDiscordCode(code, request);
    const discordUser = await fetchDiscordIdentity(token.access_token);
    const { account, memberResolution } = await resolveDiscordAccountAsync(discordUser);
    const sessionPayload = createSessionPayload({
      account: {
        ...account,
        lastAuthMethod: "discord",
        lastLoginAtUtc: new Date().toISOString(),
      },
      authMethod: "discord",
      memberResolution,
      discordUser,
    });

    const nextUrl = new URL(sessionPayload.access.approved && sessionPayload.access.linked ? "/intel" : "/unauthorized", request.url);
    const response = NextResponse.redirect(nextUrl, 303);
    response.cookies.set(DISCORD_OAUTH_STATE_COOKIE, "", clearSessionCookie(request));
    response.cookies.set(SESSION_COOKIE_NAME, await createSessionToken(sessionPayload), getCookieOptions(request));
    return response;
  } catch {
    return redirectWithAuthError(request, "discord_failed");
  }
}
