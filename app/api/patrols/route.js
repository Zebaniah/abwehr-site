import { requireApiSession } from "../../../lib/auth.js";
import { jsonNoStore } from "../../../lib/api-response.js";
import { getLocalRuntimeStatus, getPatrolDashboard } from "../../../lib/dashboard-data.js";
import { hasCapability } from "../../../lib/permissions.js";

export const dynamic = "force-dynamic";

export async function GET() {
  const { session, response } = await requireApiSession("view_patrols");
  if (response) return response;

  return jsonNoStore({
    ...(await getPatrolDashboard()),
    runtimeStatus: getLocalRuntimeStatus(),
    capabilities: {
      canEdit: hasCapability(session, "edit_patrols"),
      canAddNotes: hasCapability(session, "add_notes"),
    },
  });
}
