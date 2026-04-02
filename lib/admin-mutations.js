import crypto from "node:crypto";
import { appendSiteAudit, appendSiteNote } from "./audit-log.js";
import { readJson, readJsonl, appendJsonl, writeJson, writeJsonl } from "./repo-store.js";
import { canonicalizeCountryName, createCountryAliasMap } from "./territory-normalization.js";

function normalizeTag(value) {
  return String(value || "").trim().toUpperCase();
}

function resolveForce(ownerTag) {
  const tag = normalizeTag(ownerTag);
  const registry = readJson("data/operations/force-registry.json", []);
  return registry.find((row) => {
    return normalizeTag(row.tag) === tag || (Array.isArray(row.aliases) && row.aliases.some((alias) => normalizeTag(alias) === tag));
  }) || null;
}

function normalizeText(value) {
  const text = String(value ?? "").trim();
  return text || null;
}

function normalizeBoolean(value) {
  if (typeof value === "boolean") return value;
  const text = String(value ?? "").trim().toLowerCase();
  if (["true", "1", "yes", "on"].includes(text)) return true;
  if (["false", "0", "no", "off"].includes(text)) return false;
  return null;
}

function normalizeIso(value) {
  const text = String(value ?? "").trim();
  if (!text) return null;
  const date = new Date(text);
  if (Number.isNaN(date.getTime())) throw new Error("Time value was not valid.");
  return date.toISOString();
}

function normalizeStringArray(value) {
  if (Array.isArray(value)) {
    return value
      .map((item) => String(item || "").trim())
      .filter(Boolean);
  }
  return String(value || "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

function normalizeHexColor(value) {
  const text = String(value || "").trim();
  if (!text) return "";
  if (!/^#[0-9a-fA-F]{6}$/.test(text)) throw new Error("Color must be a 6-digit hex value.");
  return text.toUpperCase();
}

function appendMutationAuditEvent(entry) {
  const payload = {
    ts: new Date().toISOString(),
    ...entry,
  };
  appendJsonl("data/audit/mutation-events.jsonl", payload);
  return payload;
}

function createNoOpResult(previous, extra = {}) {
  return {
    noOp: true,
    previous,
    next: previous,
    changedFields: [],
    ...extra,
  };
}

function diffFields(previous, next, fields) {
  return fields
    .filter((field) => JSON.stringify(previous?.[field] ?? null) !== JSON.stringify(next?.[field] ?? null))
    .map((field) => ({
      field,
      before: previous?.[field] ?? null,
      after: next?.[field] ?? null,
    }));
}

function getBaseIndex(rows, baseRef) {
  const lookup = String(baseRef || "").trim().toUpperCase();
  return rows.findIndex((row) => {
    return String(row.baseId || "").trim().toUpperCase() === lookup || String(row.icao || "").trim().toUpperCase() === lookup;
  });
}

function appendOpsEvent({ session, next, previous, changedFields, reason, eventType }) {
  const now = new Date().toISOString();
  const payload = {
    eventId: `evt_site_${crypto.randomBytes(6).toString("hex")}`,
    occurredAtUtc: now,
    recordedAtUtc: now,
    actor: {
      actorWebsiteUsername: session.identity.username,
      actorMemberId: session.member?.memberId || "",
    },
    scope: "base",
    subjectRefs: {
      baseId: next.baseId,
      icao: next.icao,
      country: next.country,
      force: next.currentOwnerForce,
    },
    payload: {
      changedFields,
      before: previous,
      after: next,
    },
    source: "abwehr_site_admin",
    confidence: "manual",
    notes: reason,
    visibility: "internal",
    eventType,
  };
  appendJsonl("data/operations/events.jsonl", payload);
  return payload;
}

function syncTerritoryBases({ territoryCountry, force, ownerStatus }) {
  const rows = readJson("data/operations/base-state.json", []);
  const territoryOverrides = readJson("data/operations/territory-name-overrides.json", {});
  const aliasMap = createCountryAliasMap(territoryOverrides);
  const targetCountry = canonicalizeCountryName(territoryCountry, aliasMap);
  const changedBaseRefs = [];
  let changed = false;

  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index];
    const rowCountry = canonicalizeCountryName(row?.country, aliasMap);
    if (!rowCountry || rowCountry !== targetCountry) continue;

    const next = { ...row };
    let rowChanged = false;

    if (next.currentOwnerTag !== force.tag) {
      next.currentOwnerTag = force.tag;
      rowChanged = true;
    }
    if (next.currentOwnerForce !== force.force) {
      next.currentOwnerForce = force.force;
      rowChanged = true;
    }
    if (next.ownerStatus !== ownerStatus) {
      next.ownerStatus = ownerStatus;
      rowChanged = true;
    }

    if (!rowChanged) continue;

    next.updatedAtUtc = new Date().toISOString();
    rows[index] = next;
    changed = true;
    changedBaseRefs.push(next.baseId || next.icao || `base_${index + 1}`);
  }

  if (changed) {
    writeJson("data/operations/base-state.json", rows);
  }

  return { changed, changedBaseRefs };
}

export function updateBaseRecord({ session, baseRef, patch, reason }) {
  const rows = readJson("data/operations/base-state.json", []);
  const index = getBaseIndex(rows, baseRef);
  if (index < 0) throw new Error("Base not found.");

  const previous = { ...rows[index] };
  const next = { ...rows[index] };

  if (patch.currentOwnerTag != null && String(patch.currentOwnerTag).trim()) {
    const force = resolveForce(patch.currentOwnerTag);
    if (!force) throw new Error("Owner force tag was not recognized.");
    next.currentOwnerTag = force.tag;
    next.currentOwnerForce = force.force;
    next.ownerStatus = force.ownerStatus || next.ownerStatus;
  }

  if (patch.currentOwnerCountry !== undefined) next.currentOwnerCountry = normalizeText(patch.currentOwnerCountry);
  if (patch.statusText !== undefined) next.statusText = normalizeText(patch.statusText) || "unknown";
  if (patch.validity !== undefined) next.validity = normalizeText(patch.validity) || "unknown";

  if (patch.isBombed !== undefined) {
    const bombed = normalizeBoolean(patch.isBombed);
    if (bombed == null) throw new Error("Bombed state was not valid.");
    next.isBombed = bombed;
    next.bombedAtUtc = bombed ? next.bombedAtUtc || new Date().toISOString() : null;
  }

  if (patch.repairDueUtc !== undefined) next.repairDueUtc = normalizeIso(patch.repairDueUtc);
  if (patch.fobExpiryUtc !== undefined) next.fobExpiryUtc = normalizeIso(patch.fobExpiryUtc);

  const changedFields = diffFields(previous, next, [
    "currentOwnerTag",
    "currentOwnerForce",
    "currentOwnerCountry",
    "ownerStatus",
    "isBombed",
    "bombedAtUtc",
    "repairDueUtc",
    "fobExpiryUtc",
    "statusText",
    "validity",
  ]);
  if (!changedFields.length) {
    return createNoOpResult(previous);
  }

  next.updatedAtUtc = new Date().toISOString();
  changedFields.push({
    field: "updatedAtUtc",
    before: previous?.updatedAtUtc ?? null,
    after: next.updatedAtUtc,
  });

  rows[index] = next;
  writeJson("data/operations/base-state.json", rows);

  let eventType = "base_state_updated";
  const changed = new Set(changedFields.map((row) => row.field));
  if (changed.has("currentOwnerTag")) eventType = "base_captured";
  else if (changed.has("isBombed") && next.isBombed) eventType = "base_bombed";
  else if (changed.has("isBombed") && !next.isBombed) eventType = "base_repaired";
  else if (changed.has("fobExpiryUtc") && next.fobExpiryUtc) eventType = "fob_established";
  else if (changed.has("fobExpiryUtc") && !next.fobExpiryUtc) eventType = "fob_expired";

  const opsEvent = appendOpsEvent({ session, next, previous, changedFields, reason, eventType });
  const auditEvent = appendSiteAudit({
    category: "base_state",
    action: "update_base_record",
    actorUsername: session.identity.username,
    actorMemberId: session.member?.memberId || "",
    targetId: next.baseId,
    targetLabel: `${next.icao} · ${next.name}`,
    reason,
    changedFields,
    before: previous,
    after: next,
  });

  return { previous, next, changedFields, opsEvent, auditEvent };
}

export function mutateBaseState({ session, baseRef, action, ownerTag, fobExpiryUtc, reason }) {
  const patch = {};
  if (action === "mark_bombed") {
    patch.isBombed = true;
    patch.statusText = "bombed";
  } else if (action === "mark_repaired") {
    patch.isBombed = false;
    patch.repairDueUtc = "";
    patch.statusText = "operational";
  } else if (action === "change_owner") {
    patch.currentOwnerTag = ownerTag;
  } else if (action === "set_fob") {
    patch.fobExpiryUtc = fobExpiryUtc;
  } else if (action === "clear_fob") {
    patch.fobExpiryUtc = "";
  } else {
    throw new Error("Unsupported action.");
  }
  return updateBaseRecord({ session, baseRef, patch, reason });
}

export function addSiteNote({ session, targetType, targetId, visibility, note }) {
  const payload = appendSiteNote({
    targetType,
    targetId,
    visibility,
    note,
    actorUsername: session.identity.username,
    actorMemberId: session.member?.memberId || "",
  });
  appendSiteAudit({
    category: "note",
    action: "create_note",
    actorUsername: session.identity.username,
    actorMemberId: session.member?.memberId || "",
    targetId,
    targetLabel: targetType,
    reason: note,
    after: payload,
  });
}

export function updateAccountState({
  session,
  username,
  approved,
  siteRole,
  memberLookup,
  discordUserId,
  discordUsername,
  discordGlobalName,
  reason,
}) {
  const users = readJson("data/auth/users.json", []);
  const index = users.findIndex((row) => String(row.username || "").trim().toLowerCase() === String(username || "").trim().toLowerCase());
  if (index < 0) throw new Error("Account not found.");
  const previous = { ...users[index] };
  const nextDiscordUserId = discordUserId === undefined ? users[index].discordUserId : normalizeText(discordUserId) || "";
  const nextDiscordUsername = discordUsername === undefined ? users[index].discordUsername : normalizeText(discordUsername) || "";
  const nextDiscordGlobalName = discordGlobalName === undefined ? users[index].discordGlobalName : normalizeText(discordGlobalName) || "";
  const nextDiscordLinkedAtUtc = nextDiscordUserId
    ? (normalizeText(users[index].discordLinkedAtUtc) || new Date().toISOString())
    : (discordUserId === undefined ? users[index].discordLinkedAtUtc : "");
  const derivedAuthMethods = Array.from(new Set([
    users[index]?.password?.hash ? "local" : "",
    nextDiscordUserId ? "discord" : "",
  ].filter(Boolean)));
  const next = {
    ...users[index],
    approved: Boolean(approved),
    siteRole: String(siteRole || "").trim().toLowerCase(),
    memberLookup: normalizeText(memberLookup) || "",
    discordUserId: nextDiscordUserId,
    discordUsername: nextDiscordUsername,
    discordGlobalName: nextDiscordGlobalName,
    discordLinkedAtUtc: nextDiscordLinkedAtUtc,
    authMethods: users[index].authMethods === undefined ? users[index].authMethods : derivedAuthMethods,
  };
  const changedFields = diffFields(previous, next, [
    "approved",
    "siteRole",
    "memberLookup",
    "discordUserId",
    "discordUsername",
    "discordGlobalName",
    "discordLinkedAtUtc",
    "authMethods",
  ]);
  if (!changedFields.length) {
    return createNoOpResult(previous);
  }
  users[index] = next;
  writeJson("data/auth/users.json", users);
  appendSiteAudit({
    category: "account",
    action: "update_account_state",
    actorUsername: session.identity.username,
    actorMemberId: session.member?.memberId || "",
    targetId: users[index].username,
    targetLabel: users[index].username,
    reason,
    before: previous,
    after: users[index],
    changedFields,
  });
  return { previous, next: users[index], changedFields };
}

export function createManualOperationsEvent({ session, input }) {
  const now = new Date().toISOString();
  const event = {
    eventId: `evt_manual_${crypto.randomBytes(6).toString("hex")}`,
    occurredAtUtc: normalizeIso(input.occurredAtUtc) || now,
    recordedAtUtc: now,
    actor: {
      actorWebsiteUsername: session.identity.username,
      actorMemberId: session.member?.memberId || "",
    },
    scope: normalizeText(input.scope) || "operations",
    subjectRefs: {
      baseId: normalizeText(input.baseId),
      icao: normalizeText(input.icao),
      country: normalizeText(input.country),
      force: normalizeText(input.force),
      memberId: normalizeText(input.memberId),
    },
    payload: {
      summary: normalizeText(input.summary),
      details: normalizeText(input.details),
    },
    source: "abwehr_site_manual",
    confidence: "manual",
    notes: normalizeText(input.reason),
    visibility: "internal",
    eventType: normalizeText(input.eventType) || "manual_ops_event",
  };
  appendJsonl("data/operations/events.jsonl", event);
  appendSiteAudit({
    category: "operations_event",
    action: "create_manual_operations_event",
    actorUsername: session.identity.username,
    actorMemberId: session.member?.memberId || "",
    targetId: event.eventId,
    targetLabel: event.eventType,
    reason: event.notes || event.payload.summary || "Manual operations event",
    after: event,
  });
  return event;
}

export function updateTerritoryRecord({ session, country, patch, reason }) {
  const rows = readJson("data/operations/territory-state.json", {});
  const key = Object.keys(rows).find((row) => normalizeLookup(row) === normalizeLookup(country));
  const previous = key ? { ...rows[key] } : {
    country: normalizeText(country) || "",
    forceName: "",
    forceTag: "",
    ownerStatus: "unknown",
    updatedAtUtc: null,
  };
  const next = { ...previous };

  if (!next.country) throw new Error("Territory was not found.");

  if (patch.forceTag !== undefined) {
    const force = resolveForce(patch.forceTag);
    if (!force) throw new Error("Territory owner tag was not recognized.");
    next.forceTag = force.tag;
    next.forceName = force.force;
    next.ownerStatus = patch.ownerStatus !== undefined ? normalizeText(patch.ownerStatus) || force.ownerStatus || "unknown" : force.ownerStatus || next.ownerStatus || "unknown";
  }

  if (patch.forceName !== undefined) next.forceName = normalizeText(patch.forceName) || next.forceName || "";
  if (patch.ownerStatus !== undefined) next.ownerStatus = normalizeText(patch.ownerStatus) || "unknown";

  const changedFields = diffFields(previous, next, ["forceTag", "forceName", "ownerStatus"]);
  if (!changedFields.length) {
    return createNoOpResult(previous);
  }

  const force = resolveForce(next.forceTag || next.forceName);
  if (!force) throw new Error("Territory owner tag was not recognized.");

  next.updatedAtUtc = new Date().toISOString();
  changedFields.push({
    field: "updatedAtUtc",
    before: previous?.updatedAtUtc ?? null,
    after: next.updatedAtUtc,
  });

  rows[next.country] = next;
  writeJson("data/operations/territory-state.json", rows);
  const baseSync = syncTerritoryBases({
    territoryCountry: next.country,
    force,
    ownerStatus: next.ownerStatus,
  });
  if (baseSync.changedBaseRefs.length) {
    changedFields.push({
      field: "baseOwnershipSync",
      before: [],
      after: baseSync.changedBaseRefs,
    });
  }

  const opsEvent = createManualOperationsEvent({
    session,
    input: {
      eventType: "territory_owner_updated",
      scope: "territory",
      country: next.country,
      force: next.forceName,
      summary: `${next.country} owner set to ${next.forceTag || "unknown"}${baseSync.changedBaseRefs.length ? `; synced ${baseSync.changedBaseRefs.length} base(s)` : ""}`,
      details: changedFields.map((row) => `${row.field}: ${row.before ?? "null"} -> ${row.after ?? "null"}`).join("; "),
      reason,
    },
  });

  const auditEvent = appendSiteAudit({
    category: "territory_state",
    action: "update_territory_record",
    actorUsername: session.identity.username,
    actorMemberId: session.member?.memberId || "",
    targetId: next.country,
    targetLabel: next.country,
    reason,
    changedFields,
    before: previous,
    after: next,
  });

  return { previous, next, changedFields, opsEvent, auditEvent };
}

export function updateForceRecord({ session, forceRef, patch, reason }) {
  const registry = readJson("data/operations/force-registry.json", []);
  const colors = readJson("data/operations/force-colors.json", {});
  const lookup = normalizeLookup(forceRef);
  const index = registry.findIndex((row) => normalizeLookup(row.tag) === lookup || normalizeLookup(row.force) === lookup);
  if (index < 0) throw new Error("Force not found.");

  const previous = { ...registry[index], color: colors[registry[index].tag] || "" };
  const next = { ...registry[index] };

  if (patch.force !== undefined) next.force = normalizeText(patch.force) || next.force;
  if (patch.ownerStatus !== undefined) next.ownerStatus = normalizeText(patch.ownerStatus) || "unknown";
  if (patch.notes !== undefined) next.notes = normalizeText(patch.notes) || "";
  if (patch.aliases !== undefined) next.aliases = normalizeStringArray(patch.aliases);
  if (patch.tag !== undefined) {
    const tag = normalizeTag(patch.tag);
    if (!tag) throw new Error("Force tag was not valid.");
    next.tag = tag;
  }

  const nextColor = patch.color !== undefined ? normalizeHexColor(patch.color) : (colors[next.tag] || colors[registry[index].tag] || "");
  const changedFields = diffFields(previous, { ...next, color: nextColor }, ["tag", "force", "ownerStatus", "aliases", "notes", "color"]);
  if (!changedFields.length) {
    return createNoOpResult(previous);
  }

  next.updatedAtUtc = new Date().toISOString();
  changedFields.push({
    field: "updatedAtUtc",
    before: previous?.updatedAtUtc ?? null,
    after: next.updatedAtUtc,
  });

  registry[index] = next;
  if (registry[index].tag !== previous.tag) {
    delete colors[previous.tag];
  }
  if (nextColor) {
    colors[registry[index].tag] = nextColor;
    for (const alias of next.aliases || []) colors[alias] = nextColor;
  }

  writeJson("data/operations/force-registry.json", registry);
  writeJson("data/operations/force-colors.json", colors);

  const auditEvent = appendSiteAudit({
    category: "force_registry",
    action: "update_force_record",
    actorUsername: session.identity.username,
    actorMemberId: session.member?.memberId || "",
    targetId: registry[index].tag,
    targetLabel: `${registry[index].tag} · ${registry[index].force}`,
    reason,
    changedFields,
    before: previous,
    after: { ...registry[index], color: nextColor },
  });

  return { previous, next: { ...registry[index], color: nextColor }, changedFields, auditEvent };
}

export function updatePersonnelRecord({ session, memberId, patch, reason }) {
  const rows = readJson("data/personnel/members.json", []);
  const index = rows.findIndex((row) => String(row.memberId || "").trim() === String(memberId || "").trim());
  if (index < 0) throw new Error("Member not found.");

  const previous = structuredClone(rows[index]);
  const next = structuredClone(rows[index]);

  if (patch.displayName !== undefined) next.displayName = normalizeText(patch.displayName) || next.displayName;
  if (patch.serverName !== undefined) {
    const value = normalizeText(patch.serverName) || "";
    next.aliases = { ...(next.aliases || {}), serverName: value };
    next.profile = { ...(next.profile || {}), serverName: value };
    next.forceProfile = { ...(next.forceProfile || {}), serverName: value };
  }
  if (patch.callsign !== undefined) {
    const value = normalizeText(patch.callsign) || "";
    next.aliases = { ...(next.aliases || {}), callsign: value };
    next.profile = { ...(next.profile || {}), callsign: value };
    next.identity = { ...(next.identity || {}), callsignCurrent: value };
  }
  if (patch.rank !== undefined) {
    const value = normalizeText(patch.rank) || "";
    next.profile = { ...(next.profile || {}), rank: value };
    next.forceProfile = { ...(next.forceProfile || {}), rank: value };
  }
  if (patch.squadron !== undefined) {
    const value = normalizeText(patch.squadron) || "";
    next.profile = { ...(next.profile || {}), squadron: value };
    next.forceProfile = { ...(next.forceProfile || {}), squadron: value };
  }
  if (patch.specialty !== undefined) {
    const value = normalizeText(patch.specialty) || "";
    next.profile = { ...(next.profile || {}), specialty: value };
    next.forceProfile = { ...(next.forceProfile || {}), specialty: value };
  }
  if (patch.inForce !== undefined) {
    const value = normalizeBoolean(patch.inForce);
    if (value == null) throw new Error("In-force value was not valid.");
    const serialized = value ? "1" : "0";
    next.profile = { ...(next.profile || {}), inForce: serialized };
    next.forceProfile = { ...(next.forceProfile || {}), inForce: serialized };
  }
  if (patch.onLeave !== undefined) {
    const value = normalizeBoolean(patch.onLeave);
    if (value == null) throw new Error("Leave value was not valid.");
    const serialized = value ? "1" : "0";
    next.profile = { ...(next.profile || {}), leaveOfAbsence: serialized };
    next.forceProfile = { ...(next.forceProfile || {}), leaveStatus: serialized };
  }
  if (patch.training !== undefined) {
    const value = normalizeText(patch.training) || "";
    next.trainingSnapshot = { ...(next.trainingSnapshot || {}), raw: value };
  }
  if (patch.certs !== undefined) {
    const value = normalizeText(patch.certs) || "";
    next.certsSnapshot = value;
    next.qualifications = { ...(next.qualifications || {}), certsSnapshotText: value };
  }
  if (patch.infringements !== undefined) {
    const value = normalizeText(patch.infringements) || "";
    next.rawRow = { ...(next.rawRow || {}), "infringement(s)": value };
  }
  if (patch.dueForPromotion !== undefined) {
    const value = normalizeText(patch.dueForPromotion) || "no";
    next.profile = { ...(next.profile || {}), dueForPromotion: value };
    next.adminMetadata = { ...(next.adminMetadata || {}), dueForPromotion: value };
  }

  const changedFields = diffFields(previous, next, [
    "displayName",
    "aliases",
    "profile",
    "forceProfile",
    "trainingSnapshot",
    "certsSnapshot",
    "rawRow",
    "adminMetadata",
    "identity",
  ]);
  if (!changedFields.length) {
    return createNoOpResult(previous);
  }

  next.updatedAtUtc = new Date().toISOString();
  changedFields.push({
    field: "updatedAtUtc",
    before: previous?.updatedAtUtc ?? null,
    after: next.updatedAtUtc,
  });

  rows[index] = next;
  writeJson("data/personnel/members.json", rows);

  const auditEvent = appendSiteAudit({
    category: "personnel",
    action: "update_personnel_record",
    actorUsername: session.identity.username,
    actorMemberId: session.member?.memberId || "",
    targetId: next.memberId,
    targetLabel: next.displayName || next.memberId,
    reason,
    changedFields,
    before: previous,
    after: next,
  });

  return { previous, next, changedFields, auditEvent };
}

export function updatePatrolRecord({ session, patrolId, patch, reason }) {
  const rows = readJsonl("data/patrols/patrol-logs.jsonl");
  const index = rows.findIndex((row) => String(row.patrolId || "").trim() === String(patrolId || "").trim());
  if (index < 0) throw new Error("Patrol not found.");

  const previous = structuredClone(rows[index]);
  const next = structuredClone(rows[index]);

  if (patch.status !== undefined) next.status = normalizeText(patch.status) || "active";
  if (patch.lifecycleState !== undefined) next.lifecycleState = normalizeText(patch.lifecycleState) || next.lifecycleState || "active";
  if (patch.durationMinutes !== undefined) {
    const value = Number(patch.durationMinutes);
    if (!Number.isFinite(value) || value < 0) throw new Error("Duration was not valid.");
    next.durationMinutes = value;
    next.effectiveDurationMinutes = value;
    next.time = { ...(next.time || {}), durationMinutes: value };
  }
  if (patch.startUtc !== undefined) {
    const value = normalizeIso(patch.startUtc);
    next.startUtc = value;
    next.time = { ...(next.time || {}), startUtc: value };
  }
  if (patch.endUtc !== undefined) {
    const value = normalizeIso(patch.endUtc);
    next.endUtc = value;
    next.time = { ...(next.time || {}), endUtc: value };
  }
  if (patch.route !== undefined) next.route = normalizeText(patch.route) || "";
  if (patch.notes !== undefined) {
    const value = normalizeText(patch.notes) || "";
    next.importedNotes = value;
    next.lastReason = value;
  }
  if (patch.memberNameSnapshot !== undefined) next.memberNameSnapshot = normalizeText(patch.memberNameSnapshot) || next.memberNameSnapshot;

  const changedFields = diffFields(previous, next, [
    "status",
    "lifecycleState",
    "durationMinutes",
    "effectiveDurationMinutes",
    "startUtc",
    "endUtc",
    "time",
    "route",
    "importedNotes",
    "lastReason",
    "memberNameSnapshot",
  ]);
  if (!changedFields.length) return createNoOpResult(previous);

  next.currentVersion = Number(next.currentVersion || next.version || 1) + 1;
  next.version = next.currentVersion;
  next.lastEffectiveUpdateUtc = new Date().toISOString();
  next.updatedBy = session.identity.username;
  next.lastActorDiscordUsername = session.identity.username;
  next.lastReason = normalizeText(reason) || next.lastReason || "";
  changedFields.push(
    {
      field: "currentVersion",
      before: previous?.currentVersion ?? previous?.version ?? null,
      after: next.currentVersion,
    },
    {
      field: "version",
      before: previous?.version ?? null,
      after: next.version,
    },
    {
      field: "lastEffectiveUpdateUtc",
      before: previous?.lastEffectiveUpdateUtc ?? null,
      after: next.lastEffectiveUpdateUtc,
    },
    {
      field: "updatedBy",
      before: previous?.updatedBy ?? null,
      after: next.updatedBy,
    },
    {
      field: "lastActorDiscordUsername",
      before: previous?.lastActorDiscordUsername ?? null,
      after: next.lastActorDiscordUsername,
    },
    {
      field: "lastReason",
      before: previous?.lastReason ?? null,
      after: next.lastReason,
    },
  );

  rows[index] = next;
  writeJsonl("data/patrols/patrol-logs.jsonl", rows);

  const mutationEvent = appendMutationAuditEvent({
    type: "patrol_edit_site",
    sourceMode: "abwehr-site",
    actorDiscordUserId: "",
    actorDiscordUsername: session.identity.username,
    target: next.patrolId,
    patch,
    result: "success",
    reason,
  });

  const auditEvent = appendSiteAudit({
    category: "patrol",
    action: "update_patrol_record",
    actorUsername: session.identity.username,
    actorMemberId: session.member?.memberId || "",
    targetId: next.patrolId,
    targetLabel: next.memberNameSnapshot || next.patrolNumber || next.patrolId,
    reason,
    changedFields,
    before: previous,
    after: next,
  });

  return { previous, next, changedFields, mutationEvent, auditEvent };
}

function normalizeLookup(value) {
  return String(value || "").trim().toLowerCase();
}
