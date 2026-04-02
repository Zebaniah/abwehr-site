import { appConfig } from "./config.js";

function trimTrailingSlash(value) {
  return String(value || "").replace(/\/+$/, "");
}

export function isRemoteMode() {
  return appConfig.runtimeMode === "remote";
}

function requireRemoteBackendUrl() {
  const baseUrl = String(appConfig.backendBaseUrl || "").trim();
  if (!baseUrl) {
    throw new Error("ABWEHR_BACKEND_URL is required when ABWEHR_MODE=remote.");
  }
  return trimTrailingSlash(baseUrl);
}

function requireRemoteBackendToken() {
  const token = String(appConfig.backendBearerToken || "").trim();
  if (!token) {
    throw new Error("ABWEHR_BACKEND_TOKEN is required when ABWEHR_MODE=remote.");
  }
  return token;
}

function buildRemoteUrl(pathname, searchParams) {
  const url = new URL(pathname, `${requireRemoteBackendUrl()}/`);
  if (searchParams && typeof searchParams === "object") {
    for (const [key, value] of Object.entries(searchParams)) {
      if (value === undefined || value === null || value === "") continue;
      url.searchParams.set(key, String(value));
    }
  }
  return url;
}

async function parseRemoteResponse(response, expect = "json") {
  if (expect === "jsonl") {
    const contentType = String(response.headers.get("content-type") || "").toLowerCase();
    if (contentType.includes("application/json")) {
      const payload = await response.json();
      return Array.isArray(payload) ? payload : [];
    }
    const text = await response.text();
    return text
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => JSON.parse(line));
  }
  if (expect === "text") return response.text();
  if (response.status === 204) return null;
  return response.json();
}

async function remoteRequest(pathname, {
  method = "GET",
  searchParams,
  body,
  expect = "json",
  headers = {},
  cache = "no-store",
} = {}) {
  const url = buildRemoteUrl(pathname, searchParams);
  const requestHeaders = new Headers(headers);
  requestHeaders.set("Authorization", `Bearer ${requireRemoteBackendToken()}`);

  let requestBody = body;
  if (body !== undefined && body !== null && !(body instanceof FormData) && !requestHeaders.has("Content-Type")) {
    requestHeaders.set("Content-Type", "application/json");
    requestBody = JSON.stringify(body);
  }

  const response = await fetch(url, {
    method,
    headers: requestHeaders,
    body: requestBody,
    cache,
  });

  if (!response.ok) {
    let details = "";
    try {
      details = await response.text();
    } catch {
      details = "";
    }
    const summary = details || `Backend request failed with ${response.status} ${response.statusText || ""}`.trim();
    throw new Error(`${summary} (${method} ${url.toString()})`);
  }

  return parseRemoteResponse(response, expect);
}

export async function remoteGet(logicalPath) {
  return remoteRequest("/api/abwehr/data", {
    method: "GET",
    searchParams: {
      path: logicalPath,
      format: logicalPath.endsWith(".jsonl") ? "jsonl" : "json",
    },
    expect: logicalPath.endsWith(".jsonl") ? "jsonl" : "json",
  });
}

function inferMutationPayload(logicalPath, value) {
  return {
    path: logicalPath,
    value,
    rows: Array.isArray(value) ? value : [],
    row: value,
  };
}

export async function remoteMutate(endpoint, body) {
  return remoteRequest(endpoint, {
    method: "POST",
    body,
  });
}

export async function remoteSnapshot(name) {
  if (name === "intel") {
    return remoteRequest("/api/abwehr/intel-snapshot", { method: "GET" });
  }
  if (name === "dashboard") {
    return remoteRequest("/api/abwehr/dashboard-snapshot", { method: "GET" });
  }
  throw new Error(`Unsupported remote snapshot: ${name}`);
}

export async function readBackendJson(logicalPath, fallback) {
  try {
    return await remoteGet(logicalPath);
  } catch (error) {
    if (String(error?.message || "").includes(" 404 ")) return fallback;
    throw error;
  }
}

export async function readBackendJsonl(logicalPath) {
  const payload = await remoteGet(logicalPath);
  return Array.isArray(payload) ? payload : [];
}

export async function writeBackendJson(logicalPath, value) {
  return remoteMutate("/api/abwehr/data/write-json", inferMutationPayload(logicalPath, value));
}

export async function appendBackendJsonl(logicalPath, value) {
  return remoteMutate("/api/abwehr/data/append-jsonl", inferMutationPayload(logicalPath, value));
}

export async function writeBackendJsonl(logicalPath, rows) {
  return remoteMutate("/api/abwehr/data/write-jsonl", inferMutationPayload(logicalPath, Array.isArray(rows) ? rows : []));
}

export async function fetchBackendSnapshot(pathname) {
  return remoteRequest(pathname, { method: "GET" });
}

export async function postBackendMutation(pathname, payload) {
  return remoteMutate(pathname, payload);
}
