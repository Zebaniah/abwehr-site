export function createRuntimeStatus({
  mode = "local",
  backendReachable = true,
  degraded = false,
  message = "",
  disabledDomains = {},
} = {}) {
  return {
    mode,
    backendReachable: Boolean(backendReachable),
    degraded: Boolean(degraded),
    message: String(message || ""),
    disabledDomains: disabledDomains && typeof disabledDomains === "object" ? disabledDomains : {},
  };
}
