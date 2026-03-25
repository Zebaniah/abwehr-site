import { NextResponse } from "next/server";
import { getSession } from "../../../../lib/auth";
import { updateBaseRecord } from "../../../../lib/admin-mutations";
import { getBaseDetailData, getDashboardSnapshot, getForceOptions } from "../../../../lib/dashboard-data";
import { hasCapability } from "../../../../lib/permissions";

export async function GET(_request, { params }) {
  const session = await getSession();
  if (!session || !hasCapability(session, "view_bases")) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { baseRef } = await params;
  const snapshot = getDashboardSnapshot();
  const detail = getBaseDetailData(snapshot, baseRef);
  if (!detail) {
    return NextResponse.json({ error: "Base not found" }, { status: 404 });
  }

  return NextResponse.json({
    ...detail,
    forceOptions: getForceOptions(),
    capabilities: {
      canEdit: hasCapability(session, "edit_base_state"),
      canAddNotes: hasCapability(session, "add_notes"),
    },
  });
}

export async function PATCH(request, { params }) {
  const session = await getSession();
  if (!session || !hasCapability(session, "edit_base_state")) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const { baseRef } = await params;
    const body = await request.json();
    updateBaseRecord({
      session,
      baseRef,
      patch: body.patch || {},
      reason: body.reason,
    });
    const snapshot = getDashboardSnapshot();
    const detail = getBaseDetailData(snapshot, baseRef);
    return NextResponse.json({
      ok: true,
      message: "Base state updated.",
      ...detail,
    });
  } catch (error) {
    return NextResponse.json({ error: error.message || "Base update failed." }, { status: 400 });
  }
}
