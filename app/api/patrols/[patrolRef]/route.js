import { requireApiSession } from "../../../../lib/auth.js";
import { jsonNoStore } from "../../../../lib/api-response.js";
import { getPatrolDetailData } from "../../../../lib/dashboard-data.js";
import { updatePatrolRecord } from "../../../../lib/admin-mutations.js";
import { hasCapability } from "../../../../lib/permissions.js";
import { postHostedMutation, shouldUseRemoteMutations } from "../../../../lib/remote-mutations.js";

export const dynamic = "force-dynamic";

export async function GET(_request, { params }) {
  const { session, response } = await requireApiSession("view_patrols");
  if (response) return response;

  const { patrolRef } = await params;
  const detail = await getPatrolDetailData(patrolRef);
  if (!detail) return jsonNoStore({ error: "Patrol not found" }, { status: 404 });

  return jsonNoStore({
    ...detail,
    capabilities: {
      canEdit: hasCapability(session, "edit_patrols"),
      canAddNotes: hasCapability(session, "add_notes"),
    },
  });
}

export async function PATCH(request, { params }) {
  const { session, response } = await requireApiSession("edit_patrols");
  if (response) return response;

  try {
    const { patrolRef } = await params;
    const body = await request.json();
    const result = shouldUseRemoteMutations()
      ? await postHostedMutation("/api/abwehr/mutations/patrol-record", session, {
        patrolId: patrolRef,
        patch: body.patch || {},
        reason: body.reason,
      })
      : updatePatrolRecord({
        session,
        patrolId: patrolRef,
        patch: body.patch || {},
        reason: body.reason,
      });
    const detail = await getPatrolDetailData(result.next?.patrolId || result.next?.patrolLogId || patrolRef);
    return jsonNoStore({
      ok: true,
      noOp: Boolean(result.noOp),
      message: result.noOp ? "No patrol changes were applied." : "Patrol record updated.",
      ...detail,
    });
  } catch (error) {
    return jsonNoStore({ error: error.message || "Patrol update failed." }, { status: 400 });
  }
}
