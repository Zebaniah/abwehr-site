import { createRequire } from "node:module";

const require = createRequire(import.meta.url);

function readBotBaseConfig() {
  try {
    const { buildBaseConfig } = require("../../../src/config/base-config.js");
    return buildBaseConfig() || {};
  } catch {
    return {};
  }
}

function readBotSecretFile() {
  try {
    const fs = require("node:fs");
    const path = require("node:path");
    const candidate =
      process.env.LUFT_SECRETS_FILE ||
      path.resolve(process.cwd(), "secrets.local.json");
    if (!fs.existsSync(candidate)) return {};
    const parsed = JSON.parse(fs.readFileSync(candidate, "utf8"));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return parsed;
  } catch {
    return {};
  }
}

function readDiscordClientIdFallback() {
  const baseConfig = readBotBaseConfig();
  if (typeof baseConfig.eagleAppId === "string" && baseConfig.eagleAppId.trim()) {
    return baseConfig.eagleAppId.trim();
  }
  return "";
}

function readDiscordClientSecretFallback() {
  const baseConfig = readBotBaseConfig();
  if (typeof baseConfig.discordClientSecret === "string" && baseConfig.discordClientSecret.trim()) {
    return baseConfig.discordClientSecret.trim();
  }
  const secretFile = readBotSecretFile();
  if (typeof secretFile.DISCORD_CLIENT_SECRET === "string" && secretFile.DISCORD_CLIENT_SECRET.trim()) {
    return secretFile.DISCORD_CLIENT_SECRET.trim();
  }
  return "";
}

export const appConfig = {
  get runtimeMode() {
    const mode = String(process.env.ABWEHR_MODE || process.env.ABWEHR_RUNTIME_MODE || "local").trim().toLowerCase();
    return mode === "remote" ? "remote" : "local";
  },
  get sessionSecret() {
    return process.env.ABWEHR_SESSION_SECRET || process.env.SESSION_SECRET || "";
  },
  get backendBaseUrl() {
    return process.env.ABWEHR_BACKEND_URL || process.env.ABWEHR_BACKEND_BASE_URL || "";
  },
  get backendBearerToken() {
    return process.env.ABWEHR_BACKEND_TOKEN || process.env.ABWEHR_BACKEND_BEARER_TOKEN || "";
  },
  get dataRoot() {
    return process.env.ABWEHR_DATA_ROOT || "";
  },
  get discordClientId() {
    return process.env.DISCORD_CLIENT_ID || readDiscordClientIdFallback();
  },
  get discordClientSecret() {
    return process.env.DISCORD_CLIENT_SECRET || readDiscordClientSecretFallback();
  },
  get discordOAuthRedirectUri() {
    return process.env.DISCORD_OAUTH_REDIRECT_URI || "";
  },
  get adminIds() {
    return (process.env.ABWEHR_ADMIN_IDS || "")
      .split(",")
      .map((value) => value.trim())
      .filter(Boolean);
  },
};

export function requireEnv(name, value) {
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

export function isRemoteRuntime() {
  return appConfig.runtimeMode === "remote";
}
