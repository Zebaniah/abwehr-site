import { NextResponse } from "next/server";
import { getSession } from "../../../../lib/auth";
import { getDashboardSnapshot, getForceDetailData } from "../../../../lib/dashboard-data";
import { updateForceRecord } from "../../../../lib/admin-mutations";
import { hasCapability } from "../../../../lib/permissions";

export async function GET(_request, { params }) {
  const session = await getSession();
  if (!session || !hasCapability(session, "view_forces")) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { forceRef } = await params;
  const snapshot = getDashboardSnapshot();
  const detail = getForceDetailData(snapshot, forceRef);
  if (!detail) return NextResponse.json({ error: "Force not found" }, { status: 404 });

  return NextResponse.json({
    ...detail,
    capabilities: {
      canEdit: hasCapability(session, "edit_force_registry"),
      canAddNotes: hasCapability(session, "add_notes"),
    },
  });
}

export async function PATCH(request, { params }) {
  const session = await getSession();
  if (!session || !hasCapability(session, "edit_force_registry")) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const { forceRef } = await params;
    const body = await request.json();
    const result = updateForceRecord({
      session,
      forceRef,
      patch: body.patch || {},
      reason: body.reason,
    });
    const snapshot = getDashboardSnapshot();
    const detail = getForceDetailData(snapshot, result.next.tag);
    return NextResponse.json({
      ok: true,
      message: "Force record updated.",
      ...detail,
    });
  } catch (error) {
    return NextResponse.json({ error: error.message || "Force update failed." }, { status: 400 });
  }
}
