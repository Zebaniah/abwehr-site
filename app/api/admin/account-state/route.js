import { NextResponse } from "next/server.js";
import { getSession } from "../../../../lib/auth.js";
import { updateAccountState } from "../../../../lib/admin-mutations.js";
import { hasCapability } from "../../../../lib/permissions.js";
import { postHostedMutation, shouldUseRemoteMutations } from "../../../../lib/remote-mutations.js";

export async function POST(request) {
  const session = await getSession();
  if (!session || !hasCapability(session, "manage_accounts")) {
    return NextResponse.redirect(new URL("/unauthorized", request.url), 303);
  }

  try {
    const formData = await request.formData();
    const payload = {
      username: formData.get("username"),
      approved: formData.get("approved") === "on",
      siteRole: formData.get("siteRole"),
      memberLookup: formData.get("memberLookup"),
      discordUserId: formData.get("discordUserId"),
      discordUsername: formData.get("discordUsername"),
      discordGlobalName: formData.get("discordGlobalName"),
      reason: formData.get("reason"),
    };
    const result = shouldUseRemoteMutations()
      ? await postHostedMutation("/api/abwehr/mutations/account-state", session, payload)
      : updateAccountState({ session, ...payload });
    return NextResponse.redirect(new URL(result.noOp ? "/admin?status=No+account+changes+applied" : "/admin?status=Account+updated", request.url), 303);
  } catch (error) {
    return NextResponse.redirect(new URL(`/admin?status=${encodeURIComponent(error.message || "Account update failed")}`, request.url), 303);
  }
}
