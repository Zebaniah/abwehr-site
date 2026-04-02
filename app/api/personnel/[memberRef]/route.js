import { requireApiSession } from "../../../../lib/auth.js";
import { jsonNoStore } from "../../../../lib/api-response.js";
import { getPersonnelDetailData } from "../../../../lib/dashboard-data.js";
import { updatePersonnelRecord } from "../../../../lib/admin-mutations.js";
import { hasCapability } from "../../../../lib/permissions.js";
import { postHostedMutation, shouldUseRemoteMutations } from "../../../../lib/remote-mutations.js";

export const dynamic = "force-dynamic";

export async function GET(_request, { params }) {
  const { session, response } = await requireApiSession("view_personnel");
  if (response) return response;

  const { memberRef } = await params;
  const detail = await getPersonnelDetailData(memberRef);
  if (!detail) return jsonNoStore({ error: "Member not found" }, { status: 404 });

  return jsonNoStore({
    ...detail,
    capabilities: {
      canEdit: hasCapability(session, "edit_personnel"),
      canAddNotes: hasCapability(session, "add_notes"),
    },
  });
}

export async function PATCH(request, { params }) {
  const { session, response } = await requireApiSession("edit_personnel");
  if (response) return response;

  try {
    const { memberRef } = await params;
    const body = await request.json();
    const result = shouldUseRemoteMutations()
      ? await postHostedMutation("/api/abwehr/mutations/personnel-record", session, {
        memberId: memberRef,
        patch: body.patch || {},
        reason: body.reason,
      })
      : updatePersonnelRecord({
        session,
        memberId: memberRef,
        patch: body.patch || {},
        reason: body.reason,
      });
    const detail = await getPersonnelDetailData(result.next?.memberId || memberRef);
    return jsonNoStore({
      ok: true,
      noOp: Boolean(result.noOp),
      message: result.noOp ? "No personnel changes were applied." : "Personnel record updated.",
      ...detail,
    });
  } catch (error) {
    return jsonNoStore({ error: error.message || "Personnel update failed." }, { status: 400 });
  }
}
