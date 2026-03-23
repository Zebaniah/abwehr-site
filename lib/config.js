export const appConfig = {
  discordClientId: process.env.DISCORD_CLIENT_ID || "",
  discordClientSecret: process.env.DISCORD_CLIENT_SECRET || "",
  discordRedirectUri: process.env.DISCORD_REDIRECT_URI || "",
  sessionSecret: process.env.SESSION_SECRET || "",
  discordGuildId: process.env.DISCORD_GUILD_ID || "",
  discordBotToken: process.env.DISCORD_BOT_TOKEN || "",
  adminIds: (process.env.ABWEHR_ADMIN_IDS || "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean),
};

export function requireEnv(name, value) {
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}
