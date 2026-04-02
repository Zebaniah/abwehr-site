import { createRequire } from "node:module";
import path from "node:path";

const require = createRequire(import.meta.url);

export function readBotBaseConfig() {
  try {
    const configPath = path.join(process.cwd(), "src/config/base-config.js");
    const { buildBaseConfig } = require(configPath);
    return typeof buildBaseConfig === "function" ? (buildBaseConfig() || {}) : {};
  } catch {
    return {};
  }
}
