export function createRuntimeStatus({
  mode = "local",
  backendReachable = true,
  degraded = false,
  message = "",
} = {}) {
  return {
    mode,
    backendReachable: Boolean(backendReachable),
    degraded: Boolean(degraded),
    message: String(message || ""),
  };
}
