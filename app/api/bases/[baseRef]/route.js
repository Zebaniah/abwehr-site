import { NextResponse } from "next/server.js";
import { requireApiSession } from "../../../../lib/auth.js";
import { updateBaseRecord } from "../../../../lib/admin-mutations.js";
import { getBaseDetailData, getDashboardSnapshot, getForceOptions } from "../../../../lib/dashboard-data.js";
import { hasCapability } from "../../../../lib/permissions.js";
import { postHostedMutation, shouldUseRemoteMutations } from "../../../../lib/remote-mutations.js";

export async function GET(_request, { params }) {
  const { session, response } = await requireApiSession("view_bases");
  if (response) return response;

  const { baseRef } = await params;
  const snapshot = await getDashboardSnapshot();
  const detail = getBaseDetailData(snapshot, baseRef);
  if (!detail) {
    return NextResponse.json({ error: "Base not found" }, { status: 404 });
  }

  return NextResponse.json({
    ...detail,
    forceOptions: getForceOptions(snapshot),
    capabilities: {
      canEdit: hasCapability(session, "edit_base_state"),
      canAddNotes: hasCapability(session, "add_notes"),
    },
  });
}

export async function PATCH(request, { params }) {
  const { session, response } = await requireApiSession("edit_base_state");
  if (response) return response;

  try {
    const { baseRef } = await params;
    const body = await request.json();
    const result = shouldUseRemoteMutations()
      ? await postHostedMutation("/api/abwehr/mutations/base-state", session, {
        baseRef,
        patch: body.patch || {},
        reason: body.reason,
      })
      : updateBaseRecord({
        session,
        baseRef,
        patch: body.patch || {},
        reason: body.reason,
      });
    const snapshot = await getDashboardSnapshot();
    const detail = getBaseDetailData(snapshot, baseRef);
    return NextResponse.json({
      ok: true,
      noOp: Boolean(result.noOp),
      message: result.noOp ? "No base changes were applied." : "Base state updated.",
      ...detail,
      forceOptions: getForceOptions(snapshot),
      capabilities: {
        canEdit: hasCapability(session, "edit_base_state"),
        canAddNotes: hasCapability(session, "add_notes"),
      },
    });
  } catch (error) {
    return NextResponse.json({ error: error.message || "Base update failed." }, { status: 400 });
  }
}
