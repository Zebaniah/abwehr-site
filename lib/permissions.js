const roleOrder = ["public", "pilot", "intel", "ops", "command", "admin"];
const legacyRoleAliases = {
  viewer: "pilot",
};

const capabilityMatrix = {
  public: new Set([
    "view_public_map",
    "view_public_leaderboard",
    "view_public_ops",
  ]),
  pilot: new Set([
    "view_public_map",
    "view_public_leaderboard",
    "view_public_ops",
    "view_pilot_patrols",
    "view_pilot_summary",
  ]),
  intel: new Set([
    "view_public_map",
    "view_public_leaderboard",
    "view_public_ops",
    "view_pilot_patrols",
    "view_pilot_summary",
    "view_dashboard",
    "view_intel",
    "view_campaign",
    "view_forces",
    "view_bases",
    "view_history",
    "view_people",
    "view_validation",
    "view_incidents",
    "add_notes",
    "edit_people_links",
    "review_incidents",
  ]),
  ops: new Set([
    "view_public_map",
    "view_public_leaderboard",
    "view_public_ops",
    "view_pilot_patrols",
    "view_pilot_summary",
    "view_dashboard",
    "view_intel",
    "view_campaign",
    "view_forces",
    "view_bases",
    "view_history",
    "view_patrols",
    "view_people",
    "view_validation",
    "view_incidents",
    "add_notes",
    "edit_people_links",
    "edit_people_ops",
    "record_ops_event",
    "edit_patrols",
    "review_incidents",
  ]),
  command: new Set([
    "view_public_map",
    "view_public_leaderboard",
    "view_public_ops",
    "view_pilot_patrols",
    "view_pilot_summary",
    "view_dashboard",
    "view_intel",
    "view_campaign",
    "view_forces",
    "view_bases",
    "view_history",
    "view_patrols",
    "view_personnel",
    "view_people",
    "view_validation",
    "view_incidents",
    "add_notes",
    "edit_people_links",
    "edit_people_ops",
    "edit_people_core",
    "record_ops_event",
    "edit_base_state",
    "edit_territory_state",
    "edit_personnel",
    "edit_patrols",
    "review_incidents",
    "merge_people",
  ]),
  admin: new Set([
    "view_public_map",
    "view_public_leaderboard",
    "view_public_ops",
    "view_pilot_patrols",
    "view_pilot_summary",
    "view_dashboard",
    "view_intel",
    "view_campaign",
    "view_forces",
    "view_bases",
    "view_history",
    "view_patrols",
    "view_personnel",
    "view_people",
    "view_validation",
    "view_incidents",
    "view_admin",
    "add_notes",
    "edit_people_links",
    "edit_people_ops",
    "edit_people_core",
    "record_ops_event",
    "edit_base_state",
    "edit_territory_state",
    "edit_force_registry",
    "edit_personnel",
    "edit_patrols",
    "manage_accounts",
    "review_incidents",
    "merge_people",
  ]),
};

function normalizeRole(value) {
  const role = String(value || "").trim().toLowerCase();
  if (legacyRoleAliases[role]) return legacyRoleAliases[role];
  return roleOrder.includes(role) ? role : "";
}

export function resolveSiteRole(session) {
  const explicit = normalizeRole(session?.access?.siteRole);
  if (explicit) return explicit;
  const previewRole = normalizeRole(session?.access?.role);
  if (previewRole) return previewRole;
  if (session?.access?.adminOverride || session?.access?.level === "admin") return "admin";
  if (session?.access?.level === "staff") return "command";
  if (session?.access?.level === "member") return "intel";
  return "public";
}

export function hasCapability(session, capability) {
  const role = resolveSiteRole(session);
  return capabilityMatrix[role]?.has(capability) || false;
}

export function requireCapability(session, capability) {
  return hasCapability(session, capability);
}

export function getRoleLabel(role) {
  switch (normalizeRole(role)) {
    case "public":
      return "Public";
    case "pilot":
      return "Pilot";
    case "intel":
      return "Intel";
    case "ops":
      return "Ops";
    case "command":
      return "Command";
    case "admin":
      return "Admin";
    default:
      return "Public";
  }
}
