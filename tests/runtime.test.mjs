import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

const APP_ROOT = "/Users/zeb/Downloads/LUFT_BOT/apps/abwehr-site";

async function importFresh(relativePath) {
  const absolutePath = path.join(APP_ROOT, relativePath);
  return import(`${pathToFileURL(absolutePath).href}?t=${Date.now()}_${Math.random()}`);
}

function writeJsonFile(targetPath, value) {
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  fs.writeFileSync(targetPath, `${JSON.stringify(value, null, 2)}\n`, "utf8");
}

function writeJsonlFile(targetPath, rows = []) {
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  const content = (Array.isArray(rows) ? rows : []).map((row) => JSON.stringify(row)).join("\n");
  fs.writeFileSync(targetPath, content ? `${content}\n` : "", "utf8");
}

async function withTestEnv(env, run) {
  const previous = new Map();
  for (const [key, value] of Object.entries(env)) {
    previous.set(key, process.env[key]);
    process.env[key] = value;
  }
  try {
    return await run();
  } finally {
    for (const [key, value] of previous.entries()) {
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
  }
}

function hashPassword(password, salt = "testsalt000000000000000000000000") {
  return {
    algorithm: "scrypt",
    salt,
    hash: crypto.scryptSync(password, salt, 64).toString("hex"),
  };
}

function makeLocalRepoFixture({
  baseState = [],
  territoryState = {},
  forceRegistry = [],
  geofsStatus = {},
  activeState = {},
  users = [],
  members = [],
  patrolLeaderboard = [],
  patrolLogs = [],
  people = [],
  incidents = [],
} = {}) {
  const repoRoot = fs.mkdtempSync(path.join(os.tmpdir(), "abwehr-runtime-"));
  writeJsonFile(path.join(repoRoot, "data", "operations", "base-state.json"), baseState);
  writeJsonFile(path.join(repoRoot, "data", "operations", "territory-state.json"), territoryState);
  writeJsonFile(path.join(repoRoot, "data", "operations", "force-registry.json"), forceRegistry);
  writeJsonFile(path.join(repoRoot, "data", "live", "geofs-status.json"), geofsStatus);
  writeJsonFile(path.join(repoRoot, "data", "monitoring", "active-state.json"), activeState);
  writeJsonFile(path.join(repoRoot, "data", "auth", "users.json"), users);
  writeJsonFile(path.join(repoRoot, "data", "personnel", "members.json"), members);
  writeJsonFile(path.join(repoRoot, "data", "patrols", "patrol-leaderboard.json"), patrolLeaderboard);
  writeJsonlFile(path.join(repoRoot, "data", "patrols", "patrol-logs.jsonl"), patrolLogs);
  writeJsonFile(path.join(repoRoot, "data", "intel", "people.json"), {
    schemaVersion: 1,
    bootstrapVersion: 1,
    updatedAtUtc: "2026-03-28T00:00:00.000Z",
    people,
  });
  writeJsonFile(path.join(repoRoot, "data", "intel", "incidents.json"), {
    schemaVersion: 2,
    updatedAtUtc: "2026-03-28T00:00:00.000Z",
    incidents,
  });
  writeJsonFile(path.join(repoRoot, "data", "intel", "incident-effects.json"), {
    schemaVersion: 1,
    updatedAtUtc: "2026-03-28T00:00:00.000Z",
    effects: [],
  });
  writeJsonFile(path.join(repoRoot, "data", "intel", "incident-baselines.json"), {
    schemaVersion: 1,
    updatedAtUtc: "2026-03-28T00:00:00.000Z",
    bases: {},
  });
  writeJsonlFile(path.join(repoRoot, "data", "monitoring", "chat.jsonl"), []);
  writeJsonlFile(path.join(repoRoot, "data", "operations", "events.jsonl"), []);
  writeJsonlFile(path.join(repoRoot, "data", "audit", "mutation-events.jsonl"), []);
  writeJsonlFile(path.join(repoRoot, "data", "intel", "incident-events.jsonl"), []);
  writeJsonlFile(path.join(repoRoot, "data", "intel", "validation-alerts.jsonl"), []);
  writeJsonFile(path.join(repoRoot, "data", "intel", "validation-state.json"), {
    schemaVersion: 1,
    updatedAtUtc: "2026-03-28T00:00:00.000Z",
    lastProcessedChatTs: null,
  });
  return repoRoot;
}

test("runtime config exposes local and remote modes explicitly", async () => {
  await withTestEnv({
    ABWEHR_RUNTIME_MODE: "remote",
    ABWEHR_BACKEND_BASE_URL: "https://backend.example.com",
    ABWEHR_BACKEND_BEARER_TOKEN: "token-1",
  }, async () => {
    const { appConfig, isRemoteRuntime } = await importFresh("lib/config.js");
    const { getRuntimeInfo } = await importFresh("lib/repo-store.js");
    assert.equal(appConfig.runtimeMode, "remote");
    assert.equal(isRemoteRuntime(), true);
    assert.deepEqual(getRuntimeInfo(), {
      mode: "remote",
      backendReachable: true,
      degraded: false,
      message: "Hosted frontend mode is active. Operational state is sourced from the external backend.",
      disabledDomains: {},
    });
  });
});

test("local runtime status reflects startup integrity degradation", async () => {
  const repoRoot = fs.mkdtempSync(path.join(os.tmpdir(), "abwehr-runtime-"));
  fs.mkdirSync(path.join(repoRoot, "data", "live"), { recursive: true });
  fs.writeFileSync(
    path.join(repoRoot, "data", "live", "runtime-integrity.json"),
    `${JSON.stringify({
      degraded: true,
      blocking: false,
      disabledDomains: {
        force: {
          label: "Force domain",
          file: "operations/force-registry.json",
        },
      },
    }, null, 2)}\n`,
    "utf8",
  );

  await withTestEnv({
    ABWEHR_RUNTIME_MODE: "local",
    ABWEHR_REPO_ROOT: repoRoot,
  }, async () => {
    const { getRuntimeInfo } = await importFresh("lib/repo-store.js");
    const runtime = getRuntimeInfo();
    assert.equal(runtime.mode, "local");
    assert.equal(runtime.degraded, true);
    assert.equal(Boolean(runtime.disabledDomains.force), true);
  });
});

test("remote intel snapshot degrades cleanly when backend is unavailable", async () => {
  await withTestEnv({
    ABWEHR_RUNTIME_MODE: "remote",
    ABWEHR_BACKEND_BASE_URL: "https://backend.example.com",
    ABWEHR_BACKEND_BEARER_TOKEN: "token-1",
  }, async () => {
    const previousFetch = global.fetch;
    global.fetch = async () => {
      throw new Error("backend offline");
    };

    try {
      const { getIntelSnapshot } = await importFresh("lib/intel-feed.js");
      const snapshot = await getIntelSnapshot();
      assert.equal(snapshot.runtimeStatus.mode, "remote");
      assert.equal(snapshot.runtimeStatus.degraded, true);
      assert.equal(snapshot.summary.playerCount, 0);
      assert.match(snapshot.runtimeStatus.message, /Backend operational data feed unavailable/i);
    } finally {
      global.fetch = previousFetch;
    }
  });
});

test("remote local login resolves accounts through backend data endpoints", async () => {
  await withTestEnv({
    ABWEHR_RUNTIME_MODE: "remote",
    ABWEHR_BACKEND_BASE_URL: "https://backend.example.com",
    ABWEHR_BACKEND_BEARER_TOKEN: "token-1",
    SESSION_SECRET: "test-session-secret",
  }, async () => {
    const previousFetch = global.fetch;
    global.fetch = async (url) => {
      const target = new URL(String(url));
      const logicalPath = target.searchParams.get("path");
      if (target.pathname === "/api/abwehr/data" && logicalPath === "data/auth/users.json") {
        return Response.json([
          {
            accountId: "acct_remote_1",
            username: "remote_user",
            approved: true,
            siteRole: "intel",
            memberLookup: "m_remote_1",
            password: hashPassword("remote-pass"),
            authMethods: ["local"],
          },
        ]);
      }
      if (target.pathname === "/api/abwehr/data" && logicalPath === "data/personnel/members.json") {
        return Response.json([
          {
            memberId: "m_remote_1",
            displayName: "Remote User",
            profile: {
              rank: "OR-7",
              serverName: "Remote User",
              name: "Remote User",
            },
            aliases: {
              discordUsername: "remote_user",
              legacyName: "Remote User",
              serverName: "Remote User",
            },
          },
        ]);
      }
      if (target.pathname === "/api/abwehr/data" && logicalPath === "data/personnel/discord-links.json") {
        return Response.json({});
      }
      throw new Error(`Unexpected fetch: ${target.toString()}`);
    };

    try {
      const { POST } = await importFresh("app/api/auth/login/route.js");
      const form = new FormData();
      form.set("username", "remote_user");
      form.set("password", "remote-pass");
      const response = await POST(new Request("http://localhost:3000/api/auth/login", {
        method: "POST",
        body: form,
      }));
      assert.equal(response.status, 303);
      assert.equal(response.headers.get("location"), "http://localhost:3000/intel");
      assert.match(response.headers.get("set-cookie") || "", /abwehr_session=/);
    } finally {
      global.fetch = previousFetch;
    }
  });
});

test("remote mutation helper forwards writes to backend endpoints", async () => {
  await withTestEnv({
    ABWEHR_RUNTIME_MODE: "remote",
    ABWEHR_BACKEND_BASE_URL: "https://backend.example.com",
    ABWEHR_BACKEND_BEARER_TOKEN: "token-1",
    SESSION_SECRET: "test-session-secret",
  }, async () => {
    const previousFetch = global.fetch;
    const session = {
      siteAccountId: "acct_admin",
      authMethod: "local",
      identity: { username: "admin_user", authMethod: "local" },
      access: { approved: true, linked: true, level: "admin", adminOverride: false, siteRole: "admin", role: "admin" },
      memberId: "m_admin",
      discordUserId: "",
    };
    const account = {
      accountId: "acct_admin",
      username: "admin_user",
      approved: true,
      siteRole: "admin",
      memberLookup: "m_admin",
      authMethods: ["local"],
    };

    global.fetch = async (url, options = {}) => {
      const target = new URL(String(url));
      const logicalPath = target.searchParams.get("path");
      if (target.pathname === "/api/abwehr/data" && logicalPath === "data/auth/users.json") {
        return Response.json([account]);
      }
      if (target.pathname === "/api/abwehr/data" && logicalPath === "data/personnel/members.json") {
        return Response.json([
          {
            memberId: "m_admin",
            displayName: "Admin User",
            profile: { rank: "OF-1A", serverName: "Admin User", name: "Admin User" },
            aliases: { legacyName: "Admin User", serverName: "Admin User" },
          },
        ]);
      }
      if (target.pathname === "/api/abwehr/mutations/base-state") {
        const body = JSON.parse(String(options.body || "{}"));
        assert.equal(body.baseRef, "TEST");
        assert.equal(body.actor.username, "admin_user");
        return Response.json({ ok: true, noOp: false });
      }
      if (target.pathname === "/api/abwehr/dashboard-snapshot") {
        return Response.json({
          intel: {
            generatedAtUtc: "2026-03-27T00:00:00.000Z",
            live: { source: "backend", sourceLabel: "backend", updatedAtUtc: null, refreshRecommendedMs: 5000 },
            summary: { playerCount: 0, baseCount: 1, forceCount: 1, chatCount: 0, liveLinkedMembers: 0, peopleCount: 0, incidentCount: 0 },
            players: [],
            bases: [
              {
                baseId: "TEST",
                icao: "TEST",
                name: "Test Base",
                country: "Testland",
                currentOwnerTag: "LUFT",
                currentOwnerForce: "Luftwaffe",
                ownerStatus: "friendly",
                isBombed: false,
                lat: 0,
                lon: 0,
                color: "#ffffff",
                repairDueUtc: null,
                fobExpiryUtc: null,
                statusText: "operational",
                validity: "usable",
              },
            ],
            forces: [{ tag: "LUFT", force: "Luftwaffe", ownerStatus: "friendly", aliases: [] }],
            chat: [],
            personnel: { summary: { total: 0, inForce: 0, onLeave: 0, onHours: 0, promotionQueue: 0, incidents: 0, liveLinked: 0 }, roster: [], promotionQueue: [], incidents: [], liveRoster: [] },
            territories: { summary: { total: 0, luftControlled: 0, hostile: 0 }, rows: [] },
            people: [],
            validation: { total: 0, pending: 0, autoValidated: 0, disputed: 0, weakEvidence: 0 },
          },
          opsEvents: [],
          patrolLogs: [],
          siteAudit: [],
          siteNotes: [],
          mutationAudit: [],
          people: [],
          peopleEvents: [],
          incidents: [],
          incidentEvents: [],
          validation: { summary: { total: 0, pending: 0, autoValidated: 0, disputed: 0, weakEvidence: 0 }, incidents: [], recentlyInvalidated: [], dependencyBreaks: [], expiringTimers: [] },
          activePatrols: {},
          patrolTotals: {},
          patrolLeaderboard: [],
          squadronLeaderboard: [],
          users: [account],
          rules: {},
          importedNotes: [],
        });
      }
      throw new Error(`Unexpected fetch: ${target.toString()}`);
    };

    try {
      const { postHostedMutation } = await importFresh("lib/remote-mutations.js");
      const payload = await postHostedMutation("/api/abwehr/mutations/base-state", {
        ...session,
        member: { memberId: "m_admin" },
        auth: { siteAccountId: "acct_admin" },
      }, {
        baseRef: "TEST",
        patch: { statusText: "operational" },
        reason: "remote test",
      });
      assert.equal(payload.ok, true);
    } finally {
      global.fetch = previousFetch;
    }
  });
});

test("bases api payload reflects fresh canonical base-state changes", async () => {
  const baseRow = {
    baseId: "TEST",
    icao: "TEST",
    name: "Test Base",
    country: "Testland",
    currentOwnerTag: "LUFT",
    currentOwnerForce: "Luftwaffe",
    ownerStatus: "friendly",
    statusText: "operational",
    validity: "usable",
    isBombed: false,
    lat: 10,
    lon: 20,
    updatedAtUtc: "2026-03-28T00:00:00.000Z",
  };
  const repoRoot = makeLocalRepoFixture({
    baseState: [baseRow],
    forceRegistry: [
      { tag: "LUFT", force: "Luftwaffe", ownerStatus: "friendly", aliases: [] },
    ],
  });

  await withTestEnv({
    ABWEHR_RUNTIME_MODE: "local",
    ABWEHR_REPO_ROOT: repoRoot,
  }, async () => {
    const { getBasesPayload } = await importFresh("app/api/bases/route.js");
    const session = { access: { siteRole: "command" } };

    const initialPayload = await getBasesPayload(session);
    assert.equal(initialPayload.bases[0]?.statusText, "operational");

    writeJsonFile(path.join(repoRoot, "data", "operations", "base-state.json"), [
      {
        ...baseRow,
        statusText: "damaged",
        updatedAtUtc: "2026-03-28T00:05:00.000Z",
      },
    ]);

    const updatedPayload = await getBasesPayload(session);
    assert.equal(updatedPayload.bases[0]?.statusText, "damaged");
    assert.equal(updatedPayload.bases[0]?.updatedAtUtc, "2026-03-28T00:05:00.000Z");
    assert.equal(updatedPayload.forceOptions[0]?.tag, "LUFT");
  });
});

test("map workspace data matches canonical territory state", async () => {
  const repoRoot = makeLocalRepoFixture({
    baseState: [
      {
        baseId: "ALFA",
        icao: "ALFA",
        name: "Alfa Base",
        country: "Testland",
        currentOwnerTag: "LUFT",
        currentOwnerForce: "Luftwaffe",
        ownerStatus: "friendly",
        statusText: "operational",
        validity: "usable",
        isBombed: false,
        lat: 34,
        lon: -118,
        updatedAtUtc: "2026-03-28T00:00:00.000Z",
      },
    ],
    territoryState: {
      testland: {
        country: "Testland",
        forceTag: "LUFT",
        forceName: "Luftwaffe",
        ownerStatus: "friendly",
      },
    },
    forceRegistry: [
      { tag: "LUFT", force: "Luftwaffe", ownerStatus: "friendly", aliases: [] },
    ],
    geofsStatus: {
      updatedAtUtc: "2026-03-28T00:00:00.000Z",
    },
  });

  await withTestEnv({
    ABWEHR_RUNTIME_MODE: "local",
    ABWEHR_REPO_ROOT: repoRoot,
  }, async () => {
    const { getMapWorkspaceData } = await importFresh("lib/dashboard-data.js");
    const mapData = await getMapWorkspaceData();
    const territory = mapData.intel.territories.rows.find((row) => row.country === "Testland");

    assert.ok(territory);
    assert.equal(territory.currentOwnerTag, "LUFT");
    assert.equal(territory.currentOwnerForce, "Luftwaffe");
    assert.equal(territory.ownerStatus, "friendly");
    assert.equal(mapData.intel.live.source, "data/live/geofs-status.json");
  });
});

test("public map workspace data strips personnel and incident surfaces", async () => {
  const repoRoot = makeLocalRepoFixture({
    baseState: [
      {
        baseId: "ALFA",
        icao: "ALFA",
        name: "Alfa Base",
        country: "Testland",
        currentOwnerTag: "LUFT",
        currentOwnerForce: "Luftwaffe",
        ownerStatus: "friendly",
        statusText: "operational",
        validity: "usable",
        isBombed: false,
        lat: 34,
        lon: -118,
        updatedAtUtc: "2026-03-28T00:00:00.000Z",
      },
    ],
    territoryState: {
      testland: {
        country: "Testland",
        forceTag: "LUFT",
        forceName: "Luftwaffe",
        ownerStatus: "friendly",
      },
    },
    forceRegistry: [
      { tag: "LUFT", force: "Luftwaffe", ownerStatus: "friendly", aliases: [] },
    ],
    geofsStatus: {
      updatedAtUtc: "2026-03-28T00:00:00.000Z",
    },
    members: [
      { memberId: "m_public", displayName: "Hidden Member", profile: { rank: "OR-1" }, aliases: {} },
    ],
    people: [{ personId: "p_1", displayName: "Hidden Person" }],
    incidents: [{ incidentId: "inc_1", status: "chat-pass-needs-review" }],
  });

  await withTestEnv({
    ABWEHR_RUNTIME_MODE: "local",
    ABWEHR_REPO_ROOT: repoRoot,
  }, async () => {
    const { getMapWorkspaceData } = await importFresh("lib/dashboard-data.js");
    const mapData = await getMapWorkspaceData({ audience: "public" });

    assert.equal(mapData.intel.territories.rows[0]?.country, "Testland");
    assert.equal(mapData.intel.personnel.roster.length, 0);
    assert.equal(mapData.intel.people.length, 0);
    assert.equal(mapData.intel.validation.total, 0);
  });
});

test("public leaderboard and ops helpers read only canonical public files", async () => {
  const repoRoot = makeLocalRepoFixture({
    baseState: [
      {
        baseId: "TEST",
        icao: "TEST",
        name: "Test Base",
        country: "Testland",
        currentOwnerTag: "LUFT",
        currentOwnerForce: "Luftwaffe",
        ownerStatus: "friendly",
        statusText: "operational",
        validity: "usable",
        isBombed: false,
        lat: 10,
        lon: 20,
        updatedAtUtc: "2026-03-28T00:00:00.000Z",
      },
    ],
    territoryState: {
      testland: {
        country: "Testland",
        forceTag: "LUFT",
        forceName: "Luftwaffe",
        ownerStatus: "friendly",
      },
    },
    forceRegistry: [{ tag: "LUFT", force: "Luftwaffe", ownerStatus: "friendly", aliases: [] }],
    patrolLeaderboard: [
      { memberId: "m_1", displayName: "Pilot One", hours: 12, minutes: 720, rank: 1 },
    ],
  });

  await withTestEnv({
    ABWEHR_RUNTIME_MODE: "local",
    ABWEHR_REPO_ROOT: repoRoot,
  }, async () => {
    const { getPublicLeaderboardData, getPublicOpsSummaryData } = await importFresh("lib/dashboard-data.js");
    const leaderboard = getPublicLeaderboardData();
    const ops = getPublicOpsSummaryData();

    assert.equal(leaderboard[0].displayName, "Pilot One");
    assert.equal(ops.summary.territoriesOwned, 1);
    assert.equal(ops.summary.activeBases, 1);
  });
});

test("pilot patrol history is filtered to the authenticated member only", async () => {
  const repoRoot = makeLocalRepoFixture({
    patrolLogs: [
      {
        patrolId: "patrol_1",
        patrolLogId: "patrol_1",
        patrolNumber: "MAR-2026-001",
        memberId: "m_pilot",
        startUtc: "2026-03-10T00:00:00.000Z",
        endUtc: "2026-03-10T01:00:00.000Z",
        effectiveDurationMinutes: 60,
        loggedAtUtc: "2026-03-10T01:00:00.000Z",
        status: "effective",
      },
      {
        patrolId: "patrol_2",
        patrolLogId: "patrol_2",
        patrolNumber: "MAR-2026-002",
        memberId: "m_other",
        startUtc: "2026-03-11T00:00:00.000Z",
        endUtc: "2026-03-11T01:00:00.000Z",
        effectiveDurationMinutes: 60,
        loggedAtUtc: "2026-03-11T01:00:00.000Z",
        status: "effective",
      },
    ],
  });

  await withTestEnv({
    ABWEHR_RUNTIME_MODE: "local",
    ABWEHR_REPO_ROOT: repoRoot,
  }, async () => {
    const { getPilotPatrolHistory } = await importFresh("lib/dashboard-data.js");
    const rows = getPilotPatrolHistory("m_pilot");

    assert.equal(rows.length, 1);
    assert.equal(rows[0].patrolNumber, "MAR-2026-001");
  });
});

test("sensitive API guards reject pilot access with 401", async () => {
  await withTestEnv({}, async () => {
    const { getApiAuthStatus } = await importFresh("lib/auth.js");
    const authStatus = getApiAuthStatus(
      { access: { approved: true, linked: true, siteRole: "pilot", role: "pilot" } },
      "view_incidents",
      { forbiddenStatus: 401 },
    );
    assert.equal(authStatus.status, 401);
    assert.equal(authStatus.ok, false);
  });
});
