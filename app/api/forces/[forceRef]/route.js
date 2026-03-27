import { NextResponse } from "next/server.js";
import { requireApiSession } from "../../../../lib/auth.js";
import { getDashboardSnapshot, getForceDetailData } from "../../../../lib/dashboard-data.js";
import { updateForceRecord } from "../../../../lib/admin-mutations.js";
import { hasCapability } from "../../../../lib/permissions.js";
import { postHostedMutation, shouldUseRemoteMutations } from "../../../../lib/remote-mutations.js";

export async function GET(_request, { params }) {
  const { session, response } = await requireApiSession("view_intel");
  if (response) return response;

  const { forceRef } = await params;
  const snapshot = await getDashboardSnapshot();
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
  const { session, response } = await requireApiSession("edit_force_registry");
  if (response) return response;

  try {
    const { forceRef } = await params;
    const body = await request.json();
    const result = shouldUseRemoteMutations()
      ? await postHostedMutation("/api/abwehr/mutations/force-record", session, {
        forceRef,
        patch: body.patch || {},
        reason: body.reason,
      })
      : updateForceRecord({
        session,
        forceRef,
        patch: body.patch || {},
        reason: body.reason,
      });
    const snapshot = await getDashboardSnapshot();
    const detail = getForceDetailData(snapshot, result.next?.tag || forceRef);
    return NextResponse.json({
      ok: true,
      noOp: Boolean(result.noOp),
      message: result.noOp ? "No force changes were applied." : "Force record updated.",
      ...(detail || {}),
    });
  } catch (error) {
    return NextResponse.json({ error: error.message || "Force update failed." }, { status: 400 });
  }
}
