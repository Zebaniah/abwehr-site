import { NextResponse } from "next/server.js";
import { getSession } from "../../../../lib/auth.js";
import { mutateBaseState } from "../../../../lib/admin-mutations.js";
import { hasCapability } from "../../../../lib/permissions.js";
import { postHostedMutation, shouldUseRemoteMutations } from "../../../../lib/remote-mutations.js";

export async function POST(request) {
  const session = await getSession();
  if (!session || !hasCapability(session, "edit_base_state")) {
    return NextResponse.redirect(new URL("/unauthorized", request.url), 303);
  }

  try {
    const formData = await request.formData();
    const payload = {
      baseRef: formData.get("baseRef"),
      action: formData.get("action"),
      ownerTag: formData.get("ownerTag"),
      fobExpiryUtc: formData.get("fobExpiryUtc"),
      reason: formData.get("reason"),
    };
    const result = shouldUseRemoteMutations()
      ? await postHostedMutation("/api/abwehr/mutations/base-state", session, payload)
      : mutateBaseState({ session, ...payload });
    return NextResponse.redirect(new URL(result.noOp ? "/admin?status=No+base+changes+applied" : "/admin?status=Base+change+recorded", request.url), 303);
  } catch (error) {
    return NextResponse.redirect(new URL(`/admin?status=${encodeURIComponent(error.message || "Base mutation failed")}`, request.url), 303);
  }
}
