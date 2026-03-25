import { NextResponse } from "next/server";
import { getSession } from "../../../../lib/auth";
import { getDashboardSnapshot, getPersonDetailData } from "../../../../lib/dashboard-data";
import { mergePeopleRecords, mutatePersonRecord, splitPersonRecord } from "../../../../lib/people-store";
import { hasCapability } from "../../../../lib/permissions";

export async function GET(_request, { params }) {
  const session = await getSession();
  if (!session || !hasCapability(session, "view_people")) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { personRef } = await params;
  const snapshot = getDashboardSnapshot();
  const detail = getPersonDetailData(snapshot, personRef);
  if (!detail) return NextResponse.json({ error: "Person not found" }, { status: 404 });

  return NextResponse.json({
    ...detail,
    capabilities: {
      canEditLinks: hasCapability(session, "edit_people_links"),
      canEditOps: hasCapability(session, "edit_people_ops"),
      canEditCore: hasCapability(session, "edit_people_core"),
      canMerge: hasCapability(session, "merge_people"),
    },
  });
}

export async function PATCH(request, { params }) {
  const session = await getSession();
  if (!session || !hasCapability(session, "edit_people_links")) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const { personRef } = await params;
    const body = await request.json();
    if (body.action === "merge") {
      if (!hasCapability(session, "merge_people")) {
        return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
      }
      mergePeopleRecords({
        session,
        sourcePersonRef: personRef,
        targetPersonRef: body.targetPersonRef,
        reason: body.reason,
      });
    } else if (body.action === "split") {
      if (!hasCapability(session, "merge_people")) {
        return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
      }
      splitPersonRecord({
        session,
        personRef,
        callsign: body.callsign,
        reason: body.reason,
      });
    } else {
      mutatePersonRecord({
        session,
        personRef,
        patch: body.patch || {},
        reason: body.reason,
      });
    }
    const snapshot = getDashboardSnapshot();
    const detail = getPersonDetailData(snapshot, body.action === "merge" ? body.targetPersonRef : personRef);
    return NextResponse.json({
      ok: true,
      message: body.action === "merge" ? "Dossiers merged." : body.action === "split" ? "Split dossier created." : "Dossier updated.",
      ...detail,
    });
  } catch (error) {
    return NextResponse.json({ error: error.message || "Dossier update failed." }, { status: 400 });
  }
}
