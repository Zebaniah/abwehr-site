import { NextResponse } from "next/server.js";
import { requireApiSession } from "../../../../lib/auth.js";
import { getDashboardSnapshot, getIncidentDetailData } from "../../../../lib/dashboard-data.js";
import { mutateIncident } from "../../../../lib/validation-store.js";
import { hasCapability } from "../../../../lib/permissions.js";
import { postHostedMutation, shouldUseRemoteMutations } from "../../../../lib/remote-mutations.js";

export async function GET(_request, { params }) {
  const { session, response } = await requireApiSession("view_incidents");
  if (response) return response;

  const { incidentRef } = await params;
  const snapshot = await getDashboardSnapshot();
  const detail = getIncidentDetailData(snapshot, incidentRef);
  if (!detail) return NextResponse.json({ error: "Incident not found" }, { status: 404 });

  return NextResponse.json({
    ...detail,
    capabilities: {
      canReview: hasCapability(session, "review_incidents"),
    },
  });
}

export async function PATCH(request, { params }) {
  const { session, response } = await requireApiSession("review_incidents");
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
    const snapshot = await getDashboardSnapshot();
    const detail = getIncidentDetailData(snapshot, incidentRef);
    return NextResponse.json({
      ok: true,
      noOp: Boolean(result.noOp),
      message: result.noOp ? "No incident changes were applied." : "Incident updated.",
      ...detail,
    });
  } catch (error) {
    return NextResponse.json({ error: error.message || "Incident update failed." }, { status: 400 });
  }
}
