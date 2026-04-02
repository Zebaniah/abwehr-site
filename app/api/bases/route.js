import { getSessionPreview, requireApiSession } from "../../../lib/auth.js";
import { jsonNoStore } from "../../../lib/api-response.js";
import { getBaseDirectory, getForceOptions, getLocalRuntimeStatus } from "../../../lib/dashboard-data.js";
import { hasCapability } from "../../../lib/permissions.js";

export const dynamic = "force-dynamic";

export async function getBasesPayload(session) {
  return {
    bases: await getBaseDirectory({ audience: session ? "internal" : "public" }),
    forceOptions: getForceOptions(),
    runtimeStatus: getLocalRuntimeStatus(),
    capabilities: {
      canEdit: Boolean(session && hasCapability(session, "edit_base_state")),
      canAddNotes: Boolean(session && hasCapability(session, "add_notes")),
    },
  };
}

export async function GET() {
  const preview = await getSessionPreview();
  if (hasCapability(preview, "view_intel")) {
    const { session, response } = await requireApiSession("view_bases");
    if (response) return response;
    return jsonNoStore(await getBasesPayload(session));
  }
  return jsonNoStore(await getBasesPayload(null));
}
