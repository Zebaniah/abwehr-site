import { postBackendMutation } from "./backend-client.js";
import { isRemoteRuntime } from "./config.js";

function buildActorPayload(session) {
  return {
    username: session?.identity?.username || "",
    memberId: session?.member?.memberId || "",
    siteAccountId: session?.auth?.siteAccountId || session?.siteAccount?.accountId || "",
    authMethod: session?.authMethod || session?.identity?.authMethod || "",
    role: session?.access?.role || "",
  };
}

export function shouldUseRemoteMutations() {
  return isRemoteRuntime();
}

export async function postHostedMutation(pathname, session, payload) {
  return postBackendMutation(pathname, {
    actor: buildActorPayload(session),
    ...payload,
  });
}
