import { NextResponse } from "next/server";
import { getSession } from "../../../../lib/auth";
import { getDashboardSnapshot, getPatrolDetailData } from "../../../../lib/dashboard-data";
import { updatePatrolRecord } from "../../../../lib/admin-mutations";
import { hasCapability } from "../../../../lib/permissions";

export async function GET(_request, { params }) {
  const session = await getSession();
  if (!session || !hasCapability(session, "view_patrols")) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { patrolRef } = await params;
  const snapshot = getDashboardSnapshot();
  const detail = getPatrolDetailData(snapshot, patrolRef);
  if (!detail) return NextResponse.json({ error: "Patrol not found" }, { status: 404 });

  return NextResponse.json({
    ...detail,
    capabilities: {
      canEdit: hasCapability(session, "edit_patrols"),
      canAddNotes: hasCapability(session, "add_notes"),
    },
  });
}

export async function PATCH(request, { params }) {
  const session = await getSession();
  if (!session || !hasCapability(session, "edit_patrols")) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const { patrolRef } = await params;
    const body = await request.json();
    updatePatrolRecord({
      session,
      patrolId: patrolRef,
      patch: body.patch || {},
      reason: body.reason,
    });
    const snapshot = getDashboardSnapshot();
    const detail = getPatrolDetailData(snapshot, patrolRef);
    return NextResponse.json({
      ok: true,
      message: "Patrol record updated.",
      ...detail,
    });
  } catch (error) {
    return NextResponse.json({ error: error.message || "Patrol update failed." }, { status: 400 });
  }
}
