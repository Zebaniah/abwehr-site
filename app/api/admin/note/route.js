import { NextResponse } from "next/server";
import { getSession } from "../../../../lib/auth";
import { addSiteNote } from "../../../../lib/admin-mutations";
import { hasCapability } from "../../../../lib/permissions";

export async function POST(request) {
  const session = await getSession();
  if (!session || !hasCapability(session, "add_notes")) {
    return NextResponse.redirect(new URL("/unauthorized", request.url), 303);
  }

  try {
    const formData = await request.formData();
    addSiteNote({
      session,
      targetType: formData.get("targetType"),
      targetId: formData.get("targetId"),
      visibility: formData.get("visibility"),
      note: formData.get("note"),
    });
    return NextResponse.redirect(new URL("/admin?status=Note+recorded", request.url), 303);
  } catch (error) {
    return NextResponse.redirect(new URL(`/admin?status=${encodeURIComponent(error.message || "Note failed")}`, request.url), 303);
  }
}
