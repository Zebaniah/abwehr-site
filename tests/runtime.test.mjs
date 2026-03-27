import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import path from "node:path";
import { pathToFileURL } from "node:url";

const APP_ROOT = "/Users/zeb/Downloads/LUFT_BOT/apps/abwehr-site";

async function importFresh(relativePath) {
  const absolutePath = path.join(APP_ROOT, relativePath);
  return import(`${pathToFileURL(absolutePath).href}?t=${Date.now()}_${Math.random()}`);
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
    });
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
