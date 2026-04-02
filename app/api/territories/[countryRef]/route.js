import { requireApiSession } from "../../../../lib/auth.js";
import { jsonNoStore } from "../../../../lib/api-response.js";
import { getForceOptions, getTerritoryDetailData } from "../../../../lib/dashboard-data.js";
import { updateTerritoryRecord } from "../../../../lib/admin-mutations.js";
import { hasCapability } from "../../../../lib/permissions.js";
import { postHostedMutation, shouldUseRemoteMutations } from "../../../../lib/remote-mutations.js";

export const dynamic = "force-dynamic";

export async function GET(_request, { params }) {
  const { session, response } = await requireApiSession("view_intel");
  if (response) return response;

  const { countryRef } = await params;
  const detail = await getTerritoryDetailData(countryRef);
  if (!detail) return jsonNoStore({ error: "Territory not found" }, { status: 404 });

  return jsonNoStore({
    ...detail,
    forceOptions: getForceOptions(),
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
    const detail = await getTerritoryDetailData(countryRef);
    return jsonNoStore({
      ok: true,
      noOp: Boolean(result.noOp),
      message: result.noOp ? "No territory changes were applied." : "Territory updated.",
      ...detail,
      forceOptions: getForceOptions(),
      capabilities: {
        canEdit: hasCapability(session, "edit_territory_state"),
        canAddNotes: hasCapability(session, "add_notes"),
      },
    });
  } catch (error) {
    return jsonNoStore({ error: error.message || "Territory update failed." }, { status: 400 });
  }
}
