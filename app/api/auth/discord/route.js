import { NextResponse } from "next/server.js";
import {
  DISCORD_OAUTH_STATE_COOKIE,
  buildDiscordAuthorizeUrl,
  createDiscordOAuthState,
} from "../../../../lib/discord-auth.js";
import { getCookieOptions } from "../../../../lib/auth.js";

export async function GET(request) {
  const state = createDiscordOAuthState();
  const response = NextResponse.redirect(buildDiscordAuthorizeUrl(state, request), 303);
  response.cookies.set(DISCORD_OAUTH_STATE_COOKIE, state, {
    ...getCookieOptions(request),
    httpOnly: true,
    sameSite: "lax",
    maxAge: 60 * 10,
  });
  return response;
}
