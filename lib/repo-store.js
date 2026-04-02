import fs from "node:fs";
import path from "node:path";
import {
  appendBackendJsonl,
  isRemoteMode,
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

function writeFileAtomic(target, body) {
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const tmpPath = `${target}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, body, "utf8");
  fs.renameSync(tmpPath, target);
}

function getBackendConfigured() {
  return Boolean(appConfig.backendBaseUrl && appConfig.backendBearerToken);
}

function readLocalIntegritySnapshot() {
  try {
    return JSON.parse(fs.readFileSync(resolveDataPath("data/live/runtime-integrity.json"), "utf8"));
  } catch {
    return null;
  }
}

function assertLocalStoreAccess(methodName) {
  if (isRemoteMode()) {
    throw new Error(`${methodName} is not available through the synchronous local repo store in remote mode. Use the async repo-store helpers or snapshot loaders.`);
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
        : "Hosted backend is not configured. Set ABWEHR_BACKEND_URL and ABWEHR_BACKEND_TOKEN.",
    });
  }

  const integrity = readLocalIntegritySnapshot();
  if (integrity?.blocking) {
    return createRuntimeStatus({
      mode: "local",
      backendReachable: true,
      degraded: true,
      message: "Local runtime failed startup integrity checks. Critical canonical files are corrupted.",
      disabledDomains: integrity.disabledDomains || {},
    });
  }

  if (integrity?.degraded) {
    return createRuntimeStatus({
      mode: "local",
      backendReachable: true,
      degraded: true,
      message: "Local repo-backed runtime is active in degraded mode.",
      disabledDomains: integrity.disabledDomains || {},
    });
  }

  return createRuntimeStatus({
    mode: "local",
    backendReachable: true,
    degraded: false,
    message: "Local repo-backed runtime is active.",
  });
}

export function getLocalRuntimeStatus() {
  return getRuntimeInfo();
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
  writeFileAtomic(target, `${JSON.stringify(value, null, 2)}\n`);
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
  const content = (Array.isArray(rows) ? rows : []).map((row) => JSON.stringify(row)).join("\n");
  writeFileAtomic(target, content ? `${content}\n` : "");
}

export function getFileModifiedAtUtc(relativePath) {
  assertLocalStoreAccess("getFileModifiedAtUtc");
  try {
    return fs.statSync(resolveReadPath(relativePath)).mtime.toISOString();
  } catch {
    return null;
  }
}

export async function readJsonAsync(relativePath, fallback) {
  if (isRemoteMode()) {
    return readBackendJson(relativePath, fallback);
  }
  return readJson(relativePath, fallback);
}

export async function readJsonlAsync(relativePath) {
  if (isRemoteMode()) {
    return readBackendJsonl(relativePath);
  }
  return readJsonl(relativePath);
}

export async function writeJsonAsync(relativePath, value) {
  if (isRemoteMode()) {
    return writeBackendJson(relativePath, value);
  }
  return writeJson(relativePath, value);
}

export async function appendJsonlAsync(relativePath, value) {
  if (isRemoteMode()) {
    return appendBackendJsonl(relativePath, value);
  }
  return appendJsonl(relativePath, value);
}

export async function writeJsonlAsync(relativePath, rows) {
  if (isRemoteMode()) {
    return writeBackendJsonlRows(relativePath, rows);
  }
  return writeJsonl(relativePath, rows);
}
