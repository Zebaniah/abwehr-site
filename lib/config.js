export const appConfig = {
  sessionSecret: process.env.SESSION_SECRET || "",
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
