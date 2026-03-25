import { NextResponse } from "next/server";
import { getSession } from "../../../../lib/auth";
import { mutateBaseState } from "../../../../lib/admin-mutations";
import { hasCapability } from "../../../../lib/permissions";

export async function POST(request) {
  const session = await getSession();
  if (!session || !hasCapability(session, "edit_base_state")) {
    return NextResponse.redirect(new URL("/unauthorized", request.url), 303);
  }

  try {
    const formData = await request.formData();
    mutateBaseState({
      session,
      baseRef: formData.get("baseRef"),
      action: formData.get("action"),
      ownerTag: formData.get("ownerTag"),
      fobExpiryUtc: formData.get("fobExpiryUtc"),
      reason: formData.get("reason"),
    });
    return NextResponse.redirect(new URL("/admin?status=Base+change+recorded", request.url), 303);
  } catch (error) {
    return NextResponse.redirect(new URL(`/admin?status=${encodeURIComponent(error.message || "Base mutation failed")}`, request.url), 303);
  }
}
