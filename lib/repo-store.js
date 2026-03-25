import fs from "node:fs";
import path from "node:path";

const projectRoot = process.cwd();
const monitoringRoot = process.env.ABWEHR_MONITORING_ROOT
  ? path.resolve(process.env.ABWEHR_MONITORING_ROOT)
  : "";

export const repoRoot =
  process.env.ABWEHR_REPO_ROOT
    ? path.resolve(process.env.ABWEHR_REPO_ROOT)
    : path.basename(projectRoot) === "abwehr-site"
      ? path.resolve(projectRoot, "../..")
      : projectRoot;

export function resolveRepoPath(relativePath) {
  return path.join(repoRoot, relativePath);
}

function resolveReadPath(relativePath) {
  if (monitoringRoot && relativePath.startsWith("data/monitoring/")) {
    return path.join(monitoringRoot, relativePath);
  }
  return resolveRepoPath(relativePath);
}

export function readJson(relativePath, fallback) {
  try {
    return JSON.parse(fs.readFileSync(resolveReadPath(relativePath), "utf8"));
  } catch {
    return fallback;
  }
}

export function writeJson(relativePath, value) {
  const target = resolveRepoPath(relativePath);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, `${JSON.stringify(value, null, 2)}\n`, "utf8");
}

export function readJsonl(relativePath) {
  try {
    return fs
      .readFileSync(resolveReadPath(relativePath), "utf8")
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => JSON.parse(line));
  } catch {
    return [];
  }
}

export function appendJsonl(relativePath, value) {
  const target = resolveRepoPath(relativePath);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.appendFileSync(target, `${JSON.stringify(value)}\n`, "utf8");
}

export function writeJsonl(relativePath, rows) {
  const target = resolveRepoPath(relativePath);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const content = (Array.isArray(rows) ? rows : []).map((row) => JSON.stringify(row)).join("\n");
  fs.writeFileSync(target, content ? `${content}\n` : "", "utf8");
}
