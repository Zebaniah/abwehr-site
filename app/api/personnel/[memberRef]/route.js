import { NextResponse } from "next/server";
import { getSession } from "../../../../lib/auth";
import { getDashboardSnapshot, getPersonnelDetailData } from "../../../../lib/dashboard-data";
import { updatePersonnelRecord } from "../../../../lib/admin-mutations";
import { hasCapability } from "../../../../lib/permissions";

export async function GET(_request, { params }) {
  const session = await getSession();
  if (!session || !hasCapability(session, "view_personnel")) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { memberRef } = await params;
  const snapshot = getDashboardSnapshot();
  const detail = getPersonnelDetailData(snapshot, memberRef);
  if (!detail) return NextResponse.json({ error: "Member not found" }, { status: 404 });

  return NextResponse.json({
    ...detail,
    capabilities: {
      canEdit: hasCapability(session, "edit_personnel"),
      canAddNotes: hasCapability(session, "add_notes"),
    },
  });
}

export async function PATCH(request, { params }) {
  const session = await getSession();
  if (!session || !hasCapability(session, "edit_personnel")) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const { memberRef } = await params;
    const body = await request.json();
    updatePersonnelRecord({
      session,
      memberId: memberRef,
      patch: body.patch || {},
      reason: body.reason,
    });
    const snapshot = getDashboardSnapshot();
    const detail = getPersonnelDetailData(snapshot, memberRef);
    return NextResponse.json({
      ok: true,
      message: "Personnel record updated.",
      ...detail,
    });
  } catch (error) {
    return NextResponse.json({ error: error.message || "Personnel update failed." }, { status: 400 });
  }
}
