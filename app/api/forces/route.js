import { getSessionPreview, requireApiSession } from "../../../lib/auth.js";
import { jsonNoStore } from "../../../lib/api-response.js";
import { getForceProfiles, getLocalRuntimeStatus } from "../../../lib/dashboard-data.js";
import { hasCapability } from "../../../lib/permissions.js";

export const dynamic = "force-dynamic";

export async function GET() {
  const preview = await getSessionPreview();
  if (hasCapability(preview, "view_intel")) {
    const { session, response } = await requireApiSession("view_intel");
    if (response) return response;
    return jsonNoStore({
      forces: await getForceProfiles(),
      runtimeStatus: getLocalRuntimeStatus(),
      capabilities: {
        canEdit: hasCapability(session, "edit_force_registry"),
        canAddNotes: hasCapability(session, "add_notes"),
      },
    });
  }

  return jsonNoStore({
    forces: await getForceProfiles({ audience: "public" }),
    runtimeStatus: getLocalRuntimeStatus(),
    capabilities: {
      canEdit: false,
      canAddNotes: false,
    },
  });
}
