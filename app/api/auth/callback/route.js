import { NextResponse } from "next/server";
import { createSessionToken, getCookieOptions } from "../../../../lib/auth";
import { exchangeCodeForToken, fetchDiscordUser, verifyDiscordGuildMembership } from "../../../../lib/discord";
import { resolveMemberAccess } from "../../../../lib/member-access";

export async function GET(request) {
  const { searchParams, origin } = new URL(request.url);
  const code = searchParams.get("code");
  const error = searchParams.get("error");

  if (error || !code) {
    return NextResponse.redirect(new URL("/", origin));
  }

  const token = await exchangeCodeForToken(code);
  const discordUser = await fetchDiscordUser(token.access_token);
  const memberResolution = resolveMemberAccess(discordUser);

  const guildCheck = await verifyDiscordGuildMembership(discordUser.id);

  const sessionPayload = {
    discord: {
      id: discordUser.id,
      username: discordUser.username,
      globalName: discordUser.global_name || "",
      avatar: discordUser.avatar || "",
    },
    member: memberResolution.member,
    access: {
      level: memberResolution.level,
      linked: memberResolution.linked,
      guildMember: guildCheck.guildMember,
      guildCheckEnabled: guildCheck.guildCheckEnabled,
      adminOverride: memberResolution.adminOverride,
    },
  };

  const response = NextResponse.redirect(
    new URL(memberResolution.linked ? "/intel" : "/unauthorized", origin),
  );

  response.cookies.set("abwehr_session", await createSessionToken(sessionPayload), getCookieOptions());
  return response;
}
