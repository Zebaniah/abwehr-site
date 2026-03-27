import { NextResponse } from "next/server.js";
import { requireApiSession } from "../../../../lib/auth.js";
import { getDashboardSnapshot, getForceOptions, getTerritoryDetailData } from "../../../../lib/dashboard-data.js";
import { updateTerritoryRecord } from "../../../../lib/admin-mutations.js";
import { hasCapability } from "../../../../lib/permissions.js";
import { postHostedMutation, shouldUseRemoteMutations } from "../../../../lib/remote-mutations.js";

export async function GET(_request, { params }) {
  const { session, response } = await requireApiSession("view_intel");
  if (response) return response;

  const { countryRef } = await params;
  const snapshot = await getDashboardSnapshot();
  const detail = getTerritoryDetailData(snapshot, countryRef);
  if (!detail) return NextResponse.json({ error: "Territory not found" }, { status: 404 });

  return NextResponse.json({
    ...detail,
    forceOptions: getForceOptions(snapshot),
    capabilities: {
      canEdit: hasCapability(session, "edit_territory_state"),
      canAddNotes: hasCapability(session, "add_notes"),
    },
  });
}

export async function PATCH(request, { params }) {
  const { session, response } = await requireApiSession("edit_territory_state");
  if (response) return response;

  try {
    const { countryRef } = await params;
    const body = await request.json();
    const result = shouldUseRemoteMutations()
      ? await postHostedMutation("/api/abwehr/mutations/territory-state", session, {
        country: countryRef,
        patch: body.patch || {},
        reason: body.reason,
      })
      : updateTerritoryRecord({
        session,
        country: countryRef,
        patch: body.patch || {},
        reason: body.reason,
      });
    const snapshot = await getDashboardSnapshot();
    const detail = getTerritoryDetailData(snapshot, countryRef);
    return NextResponse.json({
      ok: true,
      noOp: Boolean(result.noOp),
      message: result.noOp ? "No territory changes were applied." : "Territory updated.",
      ...detail,
      forceOptions: getForceOptions(snapshot),
      capabilities: {
        canEdit: hasCapability(session, "edit_territory_state"),
        canAddNotes: hasCapability(session, "add_notes"),
      },
    });
  } catch (error) {
    return NextResponse.json({ error: error.message || "Territory update failed." }, { status: 400 });
  }
}
