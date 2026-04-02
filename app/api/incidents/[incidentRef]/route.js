import { requireApiSession } from "../../../../lib/auth.js";
import { jsonNoStore } from "../../../../lib/api-response.js";
import { getIncidentDetail, mutateIncident } from "../../../../lib/validation-store.js";
import { hasCapability } from "../../../../lib/permissions.js";
import { postHostedMutation, shouldUseRemoteMutations } from "../../../../lib/remote-mutations.js";

export const dynamic = "force-dynamic";

export async function GET(_request, { params }) {
  const { session, response } = await requireApiSession("view_incidents", { forbiddenStatus: 401 });
  if (response) return response;

  const { incidentRef } = await params;
  const detail = getIncidentDetail(incidentRef);
  if (!detail) return jsonNoStore({ error: "Incident not found" }, { status: 404 });

  return jsonNoStore({
    ...detail,
    capabilities: {
      canReview: hasCapability(session, "review_incidents"),
    },
  });
}

export async function PATCH(request, { params }) {
  const { session, response } = await requireApiSession("review_incidents", { forbiddenStatus: 401 });
  if (response) return response;

  try {
    const { incidentRef } = await params;
    const body = await request.json();
    const result = shouldUseRemoteMutations()
      ? await postHostedMutation("/api/abwehr/mutations/incident-record", session, {
        incidentRef,
        patch: body.patch || {},
        reason: body.reason,
      })
      : mutateIncident({
        session,
        incidentRef,
        patch: body.patch || {},
        reason: body.reason,
      });
    const detail = getIncidentDetail(result.next?.incidentId || incidentRef);
    return jsonNoStore({
      ok: true,
      noOp: Boolean(result.noOp),
      message: result.noOp ? "No incident changes were applied." : "Incident updated.",
      ...detail,
    });
  } catch (error) {
    return jsonNoStore({ error: error.message || "Incident update failed." }, { status: 400 });
  }
}
