const roleOrder = ["viewer", "intel", "ops", "command", "admin"];

const capabilityMatrix = {
  viewer: new Set(["view_dashboard", "view_intel", "view_people", "view_validation", "view_incidents"]),
  intel: new Set(["view_dashboard", "view_intel", "view_campaign", "view_forces", "view_bases", "view_history", "view_people", "view_validation", "view_incidents", "add_notes", "edit_people_links", "review_incidents"]),
  ops: new Set([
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
  return roleOrder.includes(role) ? role : "";
}

export function resolveSiteRole(session) {
  const explicit = normalizeRole(session?.access?.siteRole);
  if (explicit) return explicit;
  if (session?.access?.adminOverride || session?.access?.level === "admin") return "admin";
  if (session?.access?.level === "staff") return "command";
  if (session?.access?.level === "member") return "intel";
  return "viewer";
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
    case "viewer":
      return "Viewer";
    case "intel":
      return "Intel";
    case "ops":
      return "Ops";
    case "command":
      return "Command";
    case "admin":
      return "Admin";
    default:
      return "Viewer";
  }
}
