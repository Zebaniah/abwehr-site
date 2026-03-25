import { NextResponse } from "next/server";
import { getSession } from "../../../../lib/auth";
import { createManualOperationsEvent } from "../../../../lib/admin-mutations";
import { hasCapability } from "../../../../lib/permissions";

export async function POST(request) {
  const session = await getSession();
  if (!session || !hasCapability(session, "record_ops_event")) {
    return NextResponse.redirect(new URL("/unauthorized", request.url), 303);
  }

  try {
    const formData = await request.formData();
    createManualOperationsEvent({
      session,
      input: {
        eventType: formData.get("eventType"),
        occurredAtUtc: formData.get("occurredAtUtc"),
        scope: formData.get("scope"),
        baseId: formData.get("baseId"),
        icao: formData.get("icao"),
        country: formData.get("country"),
        force: formData.get("force"),
        memberId: formData.get("memberId"),
        summary: formData.get("summary"),
        details: formData.get("details"),
        reason: formData.get("reason"),
      },
    });
    return NextResponse.redirect(new URL("/admin?status=Manual+operations+event+recorded", request.url), 303);
  } catch (error) {
    return NextResponse.redirect(new URL(`/admin?status=${encodeURIComponent(error.message || "Manual event failed")}`, request.url), 303);
  }
}
