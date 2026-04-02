import { requireApiSession } from "../../../../lib/auth.js";
import { updateBaseRecord } from "../../../../lib/admin-mutations.js";
import { jsonNoStore } from "../../../../lib/api-response.js";
import { getBaseDetailData, getForceOptions } from "../../../../lib/dashboard-data.js";
import { hasCapability } from "../../../../lib/permissions.js";
import { postHostedMutation, shouldUseRemoteMutations } from "../../../../lib/remote-mutations.js";

export const dynamic = "force-dynamic";

export async function GET(_request, { params }) {
  const { session, response } = await requireApiSession("view_bases");
  if (response) return response;

  const { baseRef } = await params;
  const detail = await getBaseDetailData(baseRef);
  if (!detail) {
    return jsonNoStore({ error: "Base not found" }, { status: 404 });
  }

  return jsonNoStore({
    ...detail,
    forceOptions: getForceOptions(),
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
    const detail = await getBaseDetailData(baseRef);
    return jsonNoStore({
      ok: true,
      noOp: Boolean(result.noOp),
      message: result.noOp ? "No base changes were applied." : "Base state updated.",
      ...detail,
      forceOptions: getForceOptions(),
      capabilities: {
        canEdit: hasCapability(session, "edit_base_state"),
        canAddNotes: hasCapability(session, "add_notes"),
      },
    });
  } catch (error) {
    return jsonNoStore({ error: error.message || "Base update failed." }, { status: 400 });
  }
}
