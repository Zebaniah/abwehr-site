import { appConfig, requireEnv } from "./config";

const DISCORD_API_BASE = "https://discord.com/api/v10";

export function buildDiscordAuthorizeUrl() {
  const clientId = requireEnv("DISCORD_CLIENT_ID", appConfig.discordClientId);
  const redirectUri = requireEnv("DISCORD_REDIRECT_URI", appConfig.discordRedirectUri);
  const params = new URLSearchParams({
    client_id: clientId,
    response_type: "code",
    redirect_uri: redirectUri,
    scope: "identify guilds",
    prompt: "consent",
  });

  return `${DISCORD_API_BASE}/oauth2/authorize?${params.toString()}`;
}

export async function exchangeCodeForToken(code) {
  const clientId = requireEnv("DISCORD_CLIENT_ID", appConfig.discordClientId);
  const clientSecret = requireEnv("DISCORD_CLIENT_SECRET", appConfig.discordClientSecret);
  const redirectUri = requireEnv("DISCORD_REDIRECT_URI", appConfig.discordRedirectUri);

  const body = new URLSearchParams({
    client_id: clientId,
    client_secret: clientSecret,
    grant_type: "authorization_code",
    code,
    redirect_uri: redirectUri,
  });

  const response = await fetch(`${DISCORD_API_BASE}/oauth2/token`, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body,
    cache: "no-store",
  });

  if (!response.ok) {
    throw new Error(`Discord token exchange failed with status ${response.status}`);
  }

  return response.json();
}

export async function fetchDiscordUser(accessToken) {
  const response = await fetch(`${DISCORD_API_BASE}/users/@me`, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
    cache: "no-store",
  });

  if (!response.ok) {
    throw new Error(`Discord user fetch failed with status ${response.status}`);
  }

  return response.json();
}

export async function verifyDiscordGuildMembership(discordUserId) {
  if (!appConfig.discordGuildId || !appConfig.discordBotToken) {
    return {
      guildCheckEnabled: false,
      guildMember: null,
    };
  }

  const response = await fetch(
    `${DISCORD_API_BASE}/guilds/${appConfig.discordGuildId}/members/${discordUserId}`,
    {
      headers: {
        Authorization: `Bot ${appConfig.discordBotToken}`,
      },
      cache: "no-store",
    },
  );

  if (response.status === 404) {
    return {
      guildCheckEnabled: true,
      guildMember: false,
    };
  }

  if (!response.ok) {
    throw new Error(`Discord guild membership check failed with status ${response.status}`);
  }

  return {
    guildCheckEnabled: true,
    guildMember: true,
  };
}
