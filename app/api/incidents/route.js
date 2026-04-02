import { requireApiSession } from "../../../lib/auth.js";
import { jsonNoStore } from "../../../lib/api-response.js";
import { getLocalRuntimeStatus } from "../../../lib/repo-store.js";
import { hasCapability } from "../../../lib/permissions.js";
import { getValidationDashboardData } from "../../../lib/validation-store.js";

export const dynamic = "force-dynamic";

export async function GET() {
  const { session, response } = await requireApiSession("view_incidents", { forbiddenStatus: 401 });
  if (response) return response;

  return jsonNoStore({
    ...getValidationDashboardData(),
    runtimeStatus: getLocalRuntimeStatus(),
    capabilities: {
      canReview: hasCapability(session, "review_incidents"),
    },
  });
}
