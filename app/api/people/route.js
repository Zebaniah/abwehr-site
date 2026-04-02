import { requireApiSession } from "../../../lib/auth.js";
import { jsonNoStore } from "../../../lib/api-response.js";
import { getLocalRuntimeStatus, getPeopleDashboard } from "../../../lib/dashboard-data.js";
import { hasCapability } from "../../../lib/permissions.js";

export const dynamic = "force-dynamic";

export async function GET() {
  const { session, response } = await requireApiSession("view_people", { forbiddenStatus: 401 });
  if (response) return response;

  return jsonNoStore({
    people: await getPeopleDashboard(),
    runtimeStatus: getLocalRuntimeStatus(),
    capabilities: {
      canEditLinks: hasCapability(session, "edit_people_links"),
      canEditOps: hasCapability(session, "edit_people_ops"),
      canEditCore: hasCapability(session, "edit_people_core"),
      canMerge: hasCapability(session, "merge_people"),
    },
  });
}
