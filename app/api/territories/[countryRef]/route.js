import { NextResponse } from "next/server";
import { getSession } from "../../../../lib/auth";
import { getDashboardSnapshot, getTerritoryDetailData } from "../../../../lib/dashboard-data";
import { updateTerritoryRecord } from "../../../../lib/admin-mutations";
import { hasCapability } from "../../../../lib/permissions";

export async function GET(_request, { params }) {
  const session = await getSession();
  if (!session || !hasCapability(session, "view_campaign")) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { countryRef } = await params;
  const snapshot = getDashboardSnapshot();
  const detail = getTerritoryDetailData(snapshot, countryRef);
  if (!detail) return NextResponse.json({ error: "Territory not found" }, { status: 404 });

  return NextResponse.json({
    ...detail,
    capabilities: {
      canEdit: hasCapability(session, "edit_territory_state"),
      canAddNotes: hasCapability(session, "add_notes"),
    },
  });
}

export async function PATCH(request, { params }) {
  const session = await getSession();
  if (!session || !hasCapability(session, "edit_territory_state")) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const { countryRef } = await params;
    const body = await request.json();
    updateTerritoryRecord({
      session,
      country: countryRef,
      patch: body.patch || {},
      reason: body.reason,
    });
    const snapshot = getDashboardSnapshot();
    const detail = getTerritoryDetailData(snapshot, countryRef);
    return NextResponse.json({
      ok: true,
      message: "Territory updated.",
      ...detail,
    });
  } catch (error) {
    return NextResponse.json({ error: error.message || "Territory update failed." }, { status: 400 });
  }
}
