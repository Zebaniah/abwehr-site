import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

const APP_ROOT = "/Users/zeb/Downloads/LUFT_BOT/apps/abwehr-site";

function writeJson(targetPath, value) {
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  fs.writeFileSync(targetPath, `${JSON.stringify(value, null, 2)}\n`, "utf8");
}

function hashPassword(password, salt = "testsalt000000000000000000000000") {
  const hash = crypto.scryptSync(password, salt, 64).toString("hex");
  return {
    algorithm: "scrypt",
    salt,
    hash,
  };
}

function makeTempRepo({ users = [], members = [], discordLinks = {} } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "abwehr-auth-"));
  writeJson(path.join(root, "data/auth/users.json"), users);
  writeJson(path.join(root, "data/personnel/members.json"), members);
  writeJson(path.join(root, "data/personnel/discord-links.json"), discordLinks);
  return root;
}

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

function makeMember({
  memberId = "m_1",
  discordUserId = "",
  discordUsername = "",
  serverName = "GenLt. Psyche",
  legacyName = "Psyche",
  rank = "GEN",
} = {}) {
  return {
    memberId,
    displayName: serverName,
    profile: {
      rank,
      serverName,
      name: legacyName,
    },
    aliases: {
      discordUserId,
      discordUsername,
      serverName,
      legacyName,
    },
  };
}

test("local login still works for approved linked accounts", async () => {
  const root = makeTempRepo({
    users: [
      {
        username: "pheonix_psyche",
        approved: true,
        siteRole: "admin",
        memberLookup: "phoenix_psyche",
        password: hashPassword("secret-pass"),
      },
    ],
    members: [makeMember({ memberId: "m_psyche", discordUsername: "phoenix_psyche" })],
    discordLinks: { phoenix_psyche: "m_psyche" },
  });

  await withTestEnv({
    ABWEHR_REPO_ROOT: root,
    SESSION_SECRET: "test-session-secret",
  }, async () => {
    const { POST } = await importFresh("app/api/auth/login/route.js");
    const form = new FormData();
    form.set("username", "pheonix_psyche");
    form.set("password", "secret-pass");
    const response = await POST(new Request("http://localhost:3000/api/auth/login", {
      method: "POST",
      body: form,
    }));
    assert.equal(response.status, 303);
    assert.equal(response.headers.get("location"), "http://localhost:3000/intel");
    assert.match(response.headers.get("set-cookie") || "", /abwehr_session=/);
  });
});

test("invalid local login still fails correctly", async () => {
  const root = makeTempRepo({
    users: [
      {
        username: "pheonix_psyche",
        approved: true,
        siteRole: "admin",
        memberLookup: "phoenix_psyche",
        password: hashPassword("secret-pass"),
      },
    ],
    members: [makeMember({ memberId: "m_psyche", discordUsername: "phoenix_psyche" })],
    discordLinks: { phoenix_psyche: "m_psyche" },
  });

  await withTestEnv({
    ABWEHR_REPO_ROOT: root,
    SESSION_SECRET: "test-session-secret",
  }, async () => {
    const { POST } = await importFresh("app/api/auth/login/route.js");
    const form = new FormData();
    form.set("username", "pheonix_psyche");
    form.set("password", "wrong-pass");
    const response = await POST(new Request("http://localhost:3000/api/auth/login", {
      method: "POST",
      body: form,
    }));
    assert.equal(response.status, 303);
    assert.equal(response.headers.get("location"), "http://localhost:3000/login?error=invalid");
  });
});

test("discord callback resolves into the same approved linked account when a member link exists", async () => {
  const root = makeTempRepo({
    users: [
      {
        username: "pheonix_psyche",
        approved: true,
        siteRole: "admin",
        memberLookup: "phoenix_psyche",
        password: hashPassword("secret-pass"),
      },
    ],
    members: [makeMember({ memberId: "m_psyche", discordUserId: "discord-1", discordUsername: "phoenix_psyche" })],
    discordLinks: { "discord-1": "m_psyche", phoenix_psyche: "m_psyche" },
  });

  await withTestEnv({
    ABWEHR_REPO_ROOT: root,
    SESSION_SECRET: "test-session-secret",
    DISCORD_CLIENT_ID: "cid",
    DISCORD_CLIENT_SECRET: "csecret",
    DISCORD_OAUTH_REDIRECT_URI: "http://localhost:3000/api/auth/callback/discord",
  }, async () => {
    const previousFetch = global.fetch;
    global.fetch = async (url) => {
      if (String(url).includes("/oauth2/token")) {
        return Response.json({ access_token: "discord-token", token_type: "Bearer" });
      }
      return Response.json({
        id: "discord-1",
        username: "phoenix_psyche",
        global_name: "GenLt. Psyche",
        avatar: "avatar-hash",
      });
    };

    try {
      const { GET } = await importFresh("app/api/auth/callback/discord/route.js");
      const response = await GET(new Request("http://localhost:3000/api/auth/callback/discord?code=abc&state=state123", {
        headers: {
          cookie: "abwehr_discord_oauth_state=state123",
        },
      }));
      assert.equal(response.status, 303);
      assert.equal(response.headers.get("location"), "http://localhost:3000/intel");
      assert.match(response.headers.get("set-cookie") || "", /abwehr_session=/);

      const users = JSON.parse(fs.readFileSync(path.join(root, "data/auth/users.json"), "utf8"));
      assert.equal(users[0].discordUserId, "discord-1");
      assert.equal(users[0].username, "pheonix_psyche");
    } finally {
      global.fetch = previousFetch;
    }
  });
});

test("discord callback creates a pending unauthorized account when no approved link exists", async () => {
  const root = makeTempRepo({
    users: [],
    members: [],
    discordLinks: {},
  });

  await withTestEnv({
    ABWEHR_REPO_ROOT: root,
    SESSION_SECRET: "test-session-secret",
    DISCORD_CLIENT_ID: "cid",
    DISCORD_CLIENT_SECRET: "csecret",
    DISCORD_OAUTH_REDIRECT_URI: "http://localhost:3000/api/auth/callback/discord",
  }, async () => {
    const previousFetch = global.fetch;
    global.fetch = async (url) => {
      if (String(url).includes("/oauth2/token")) {
        return Response.json({ access_token: "discord-token", token_type: "Bearer" });
      }
      return Response.json({
        id: "discord-pending",
        username: "pending_user",
        global_name: "Pending User",
        avatar: "avatar-hash",
      });
    };

    try {
      const { GET } = await importFresh("app/api/auth/callback/discord/route.js");
      const response = await GET(new Request("http://localhost:3000/api/auth/callback/discord?code=abc&state=state456", {
        headers: {
          cookie: "abwehr_discord_oauth_state=state456",
        },
      }));
      assert.equal(response.status, 303);
      assert.equal(response.headers.get("location"), "http://localhost:3000/unauthorized");

      const users = JSON.parse(fs.readFileSync(path.join(root, "data/auth/users.json"), "utf8"));
      assert.equal(users.length, 1);
      assert.equal(users[0].approved, false);
      assert.equal(users[0].discordUserId, "discord-pending");
    } finally {
      global.fetch = previousFetch;
    }
  });
});

test("logout clears session cookies after either auth method", async () => {
  await withTestEnv({
    SESSION_SECRET: "test-session-secret",
  }, async () => {
    const { POST } = await importFresh("app/api/auth/logout/route.js");
    const response = await POST(new Request("http://localhost:3000/api/auth/logout", {
      method: "POST",
    }));
    assert.equal(response.status, 303);
    const cookies = response.headers.getSetCookie();
    assert.ok(cookies.some((value) => value.startsWith("abwehr_session=")));
    assert.ok(cookies.some((value) => value.startsWith("abwehr_session_v2=")));
  });
});

test("page guards redirect while API guards return JSON auth errors", async () => {
  await withTestEnv({
    SESSION_SECRET: "test-session-secret",
  }, async () => {
    const auth = await importFresh("lib/auth.js");
    assert.equal(auth.getPageAuthRedirect(null), "/login");
    assert.equal(auth.getPageAuthRedirect({ access: { approved: false, linked: false } }), "/unauthorized");
    assert.deepEqual(auth.getApiAuthStatus(null), {
      ok: false,
      status: 401,
      error: "Authentication required.",
      code: "auth_required",
    });
    assert.deepEqual(auth.getApiAuthStatus({ access: { approved: true, linked: false } }), {
      ok: false,
      status: 403,
      error: "Forbidden.",
      code: "forbidden",
    });
  });
});

test("session payload records auth method and linked discord/local accounts resolve to the same identity", async () => {
  const root = makeTempRepo({
    users: [
      {
        username: "pheonix_psyche",
        approved: true,
        siteRole: "admin",
        memberLookup: "phoenix_psyche",
        password: hashPassword("secret-pass"),
      },
    ],
    members: [makeMember({ memberId: "m_psyche", discordUserId: "discord-1", discordUsername: "phoenix_psyche" })],
    discordLinks: { "discord-1": "m_psyche", phoenix_psyche: "m_psyche" },
  });

  await withTestEnv({
    ABWEHR_REPO_ROOT: root,
    SESSION_SECRET: "test-session-secret",
  }, async () => {
    const auth = await importFresh("lib/auth.js");
    const { findSiteAccountByUsername } = await importFresh("lib/site-accounts.js");
    const { resolveMemberAccessByLookup } = await importFresh("lib/member-access.js");
    const { resolveDiscordAccount } = await importFresh("lib/discord-auth.js");

    const localAccount = findSiteAccountByUsername("pheonix_psyche");
    const localPayload = auth.createSessionPayload({
      account: localAccount,
      authMethod: "local",
      memberResolution: resolveMemberAccessByLookup(localAccount.memberLookup),
    });

    const discordResolution = resolveDiscordAccount({
      id: "discord-1",
      username: "phoenix_psyche",
      global_name: "GenLt. Psyche",
      discriminator: "0",
      avatar: "avatar",
    });
    const discordPayload = auth.createSessionPayload({
      account: discordResolution.account,
      authMethod: "discord",
      memberResolution: discordResolution.memberResolution,
      discordUser: {
        id: "discord-1",
        username: "phoenix_psyche",
        global_name: "GenLt. Psyche",
        avatar: "avatar",
      },
    });

    assert.equal(localPayload.siteAccountId, discordPayload.siteAccountId);
    assert.equal(localPayload.memberId, discordPayload.memberId);
    assert.equal(localPayload.authMethod, "local");
    assert.equal(discordPayload.authMethod, "discord");
  });
});
