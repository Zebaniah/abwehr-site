import fs from "node:fs";
import path from "node:path";
import {
  appendBackendJsonl,
  readBackendJson,
  readBackendJsonl,
  writeBackendJson,
  writeBackendJsonl as writeBackendJsonlRows,
} from "./backend-client.js";
import { appConfig } from "./config.js";
import { createRuntimeStatus } from "./runtime-status.js";

const projectRoot = process.cwd();

function getMonitoringRoot() {
  return process.env.ABWEHR_MONITORING_ROOT
    ? path.resolve(process.env.ABWEHR_MONITORING_ROOT)
    : "";
}

function getConfiguredDataRoot() {
  return process.env.ABWEHR_DATA_ROOT
    ? path.resolve(process.env.ABWEHR_DATA_ROOT)
    : "";
}

export function getRepoRoot() {
  return process.env.ABWEHR_REPO_ROOT
    ? path.resolve(process.env.ABWEHR_REPO_ROOT)
    : path.basename(projectRoot) === "abwehr-site"
      ? path.resolve(projectRoot, "../..")
      : projectRoot;
}

export function resolveRepoPath(relativePath) {
  return path.join(getRepoRoot(), relativePath);
}

export function resolveDataPath(relativePath) {
  const cleanRelativePath = String(relativePath || "").replace(/^data[\\/]/, "");
  const configuredDataRoot = getConfiguredDataRoot();
  return configuredDataRoot
    ? path.join(configuredDataRoot, cleanRelativePath)
    : path.join(getRepoRoot(), "data", cleanRelativePath);
}

function resolveReadPath(relativePath) {
  const monitoringRoot = getMonitoringRoot();
  const configuredDataRoot = getConfiguredDataRoot();
  if (monitoringRoot && relativePath.startsWith("data/monitoring/") && !configuredDataRoot) {
    return path.join(monitoringRoot, relativePath);
  }
  if (String(relativePath || "").startsWith("data/")) {
    return resolveDataPath(relativePath);
  }
  return resolveRepoPath(relativePath);
}

function isRemoteRuntime() {
  return appConfig.runtimeMode === "remote";
}

function getBackendConfigured() {
  return Boolean(appConfig.backendBaseUrl && appConfig.backendBearerToken);
}

function assertLocalStoreAccess(methodName) {
  if (isRemoteRuntime()) {
    throw new Error(`${methodName} is not available through the synchronous local repo store in remote runtime mode.`);
  }
}

export function getRuntimeInfo() {
  const mode = appConfig.runtimeMode;
  if (mode === "remote") {
    const configured = getBackendConfigured();
    return createRuntimeStatus({
      mode,
      backendReachable: configured,
      degraded: !configured,
      message: configured
        ? "Hosted frontend mode is active. Operational state is sourced from the external backend."
        : "Hosted backend is not configured. Set ABWEHR_BACKEND_BASE_URL and ABWEHR_BACKEND_BEARER_TOKEN.",
    });
  }

  return createRuntimeStatus({
    mode: "local",
    backendReachable: true,
    degraded: false,
    message: "Local repo-backed runtime is active.",
  });
}

export function readJson(relativePath, fallback) {
  assertLocalStoreAccess("readJson");
  try {
    return JSON.parse(fs.readFileSync(resolveReadPath(relativePath), "utf8"));
  } catch {
    return fallback;
  }
}

export function writeJson(relativePath, value) {
  assertLocalStoreAccess("writeJson");
  const target = String(relativePath || "").startsWith("data/")
    ? resolveDataPath(relativePath)
    : resolveRepoPath(relativePath);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, `${JSON.stringify(value, null, 2)}\n`, "utf8");
}

export function readJsonl(relativePath) {
  assertLocalStoreAccess("readJsonl");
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
  assertLocalStoreAccess("appendJsonl");
  const target = String(relativePath || "").startsWith("data/")
    ? resolveDataPath(relativePath)
    : resolveRepoPath(relativePath);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.appendFileSync(target, `${JSON.stringify(value)}\n`, "utf8");
}

export function writeJsonl(relativePath, rows) {
  assertLocalStoreAccess("writeJsonl");
  const target = String(relativePath || "").startsWith("data/")
    ? resolveDataPath(relativePath)
    : resolveRepoPath(relativePath);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const content = (Array.isArray(rows) ? rows : []).map((row) => JSON.stringify(row)).join("\n");
  fs.writeFileSync(target, content ? `${content}\n` : "", "utf8");
}

export async function readJsonAsync(relativePath, fallback) {
  if (isRemoteRuntime()) {
    return readBackendJson(relativePath, fallback);
  }
  return readJson(relativePath, fallback);
}

export async function readJsonlAsync(relativePath) {
  if (isRemoteRuntime()) {
    return readBackendJsonl(relativePath);
  }
  return readJsonl(relativePath);
}

export async function writeJsonAsync(relativePath, value) {
  if (isRemoteRuntime()) {
    return writeBackendJson(relativePath, value);
  }
  return writeJson(relativePath, value);
}

export async function appendJsonlAsync(relativePath, value) {
  if (isRemoteRuntime()) {
    return appendBackendJsonl(relativePath, value);
  }
  return appendJsonl(relativePath, value);
}

export async function writeJsonlAsync(relativePath, rows) {
  if (isRemoteRuntime()) {
    return writeBackendJsonlRows(relativePath, rows);
  }
  return writeJsonl(relativePath, rows);
}
