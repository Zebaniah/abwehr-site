import { NextResponse } from "next/server";
import { getSession } from "../../../../lib/auth";
import { getDashboardSnapshot, getIncidentDetailData } from "../../../../lib/dashboard-data";
import { mutateIncident } from "../../../../lib/validation-store";
import { hasCapability } from "../../../../lib/permissions";

export async function GET(_request, { params }) {
  const session = await getSession();
  if (!session || !hasCapability(session, "view_incidents")) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { incidentRef } = await params;
  const snapshot = getDashboardSnapshot();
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
  const session = await getSession();
  if (!session || !hasCapability(session, "review_incidents")) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const { incidentRef } = await params;
    const body = await request.json();
    mutateIncident({
      session,
      incidentRef,
      patch: body.patch || {},
      reason: body.reason,
    });
    const snapshot = getDashboardSnapshot();
    const detail = getIncidentDetailData(snapshot, incidentRef);
    return NextResponse.json({
      ok: true,
      message: "Incident updated.",
      ...detail,
    });
  } catch (error) {
    return NextResponse.json({ error: error.message || "Incident update failed." }, { status: 400 });
  }
}
