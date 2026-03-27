import { appConfig, requireEnv } from "./config.js";

function trimTrailingSlash(value) {
  return String(value || "").replace(/\/+$/, "");
}

function buildBackendUrl(pathname, searchParams) {
  const baseUrl = requireEnv("ABWEHR_BACKEND_BASE_URL", appConfig.backendBaseUrl);
  const url = new URL(pathname, `${trimTrailingSlash(baseUrl)}/`);
  if (searchParams && typeof searchParams === "object") {
    for (const [key, value] of Object.entries(searchParams)) {
      if (value === undefined || value === null || value === "") continue;
      url.searchParams.set(key, String(value));
    }
  }
  return url;
}

function getAuthorizationHeader() {
  const token = requireEnv("ABWEHR_BACKEND_BEARER_TOKEN", appConfig.backendBearerToken);
  return `Bearer ${token}`;
}

async function parseJsonlResponse(response) {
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

export async function fetchBackend(pathname, {
  method = "GET",
  searchParams,
  body,
  headers = {},
  expect = "json",
  cache = "no-store",
} = {}) {
  const url = buildBackendUrl(pathname, searchParams);
  const requestHeaders = new Headers(headers);
  requestHeaders.set("Authorization", getAuthorizationHeader());

  let requestBody = body;
  if (body && !(body instanceof FormData) && !requestHeaders.has("Content-Type")) {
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
    const text = await response.text().catch(() => "");
    const error = new Error(text || `Backend request failed with ${response.status}.`);
    error.status = response.status;
    error.url = url.toString();
    throw error;
  }

  if (expect === "response") return response;
  if (expect === "jsonl") return parseJsonlResponse(response);
  if (expect === "text") return response.text();
  if (response.status === 204) return null;
  return response.json();
}

export async function readBackendJson(logicalPath, fallback) {
  try {
    return await fetchBackend("/api/abwehr/data", {
      searchParams: {
        path: logicalPath,
        format: "json",
      },
    });
  } catch (error) {
    if (error?.status === 404) return fallback;
    throw error;
  }
}

export async function readBackendJsonl(logicalPath) {
  return fetchBackend("/api/abwehr/data", {
    searchParams: {
      path: logicalPath,
      format: "jsonl",
    },
    expect: "jsonl",
  });
}

export async function writeBackendJson(logicalPath, value) {
  return fetchBackend("/api/abwehr/data", {
    method: "PUT",
    searchParams: {
      path: logicalPath,
    },
    body: value,
  });
}

export async function appendBackendJsonl(logicalPath, value) {
  return fetchBackend("/api/abwehr/data/append", {
    method: "POST",
    searchParams: {
      path: logicalPath,
    },
    body: value,
  });
}

export async function writeBackendJsonl(logicalPath, rows) {
  return fetchBackend("/api/abwehr/data", {
    method: "PUT",
    searchParams: {
      path: logicalPath,
      format: "jsonl",
    },
    body: Array.isArray(rows) ? rows : [],
  });
}

export async function fetchBackendSnapshot(pathname) {
  return fetchBackend(pathname, { method: "GET" });
}

export async function postBackendMutation(pathname, payload) {
  return fetchBackend(pathname, {
    method: "POST",
    body: payload,
  });
}
