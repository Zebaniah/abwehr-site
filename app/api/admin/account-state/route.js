import { NextResponse } from "next/server";
import { getSession } from "../../../../lib/auth";
import { updateAccountState } from "../../../../lib/admin-mutations";
import { hasCapability } from "../../../../lib/permissions";

export async function POST(request) {
  const session = await getSession();
  if (!session || !hasCapability(session, "manage_accounts")) {
    return NextResponse.redirect(new URL("/unauthorized", request.url), 303);
  }

  try {
    const formData = await request.formData();
    updateAccountState({
      session,
      username: formData.get("username"),
      approved: formData.get("approved") === "on",
      siteRole: formData.get("siteRole"),
      memberLookup: formData.get("memberLookup"),
      reason: formData.get("reason"),
    });
    return NextResponse.redirect(new URL("/admin?status=Account+updated", request.url), 303);
  } catch (error) {
    return NextResponse.redirect(new URL(`/admin?status=${encodeURIComponent(error.message || "Account update failed")}`, request.url), 303);
  }
}
