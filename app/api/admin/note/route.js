import { NextResponse } from "next/server.js";
import { getSession } from "../../../../lib/auth.js";
import { addSiteNote } from "../../../../lib/admin-mutations.js";
import { hasCapability } from "../../../../lib/permissions.js";
import { postHostedMutation, shouldUseRemoteMutations } from "../../../../lib/remote-mutations.js";

export async function POST(request) {
  const session = await getSession();
  if (!session || !hasCapability(session, "add_notes")) {
    return NextResponse.redirect(new URL("/unauthorized", request.url), 303);
  }

  try {
    const formData = await request.formData();
    const payload = {
      targetType: formData.get("targetType"),
      targetId: formData.get("targetId"),
      visibility: formData.get("visibility"),
      note: formData.get("note"),
    };
    if (shouldUseRemoteMutations()) {
      await postHostedMutation("/api/abwehr/mutations/note", session, payload);
    } else {
      addSiteNote({ session, ...payload });
    }
    return NextResponse.redirect(new URL("/admin?status=Note+recorded", request.url), 303);
  } catch (error) {
    return NextResponse.redirect(new URL(`/admin?status=${encodeURIComponent(error.message || "Note failed")}`, request.url), 303);
  }
}
