import { NextResponse } from "next/server.js";
import { requireApiSession } from "../../../../lib/auth.js";
import { getDashboardSnapshot, getPersonDetailData } from "../../../../lib/dashboard-data.js";
import { mergePeopleRecords, mutatePersonRecord, splitPersonRecord } from "../../../../lib/people-store.js";
import { hasCapability } from "../../../../lib/permissions.js";
import { postHostedMutation, shouldUseRemoteMutations } from "../../../../lib/remote-mutations.js";

export async function GET(_request, { params }) {
  const { session, response } = await requireApiSession("view_people");
  if (response) return response;

  const { personRef } = await params;
  const snapshot = await getDashboardSnapshot();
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
  const { session, response } = await requireApiSession("edit_people_links");
  if (response) return response;

  try {
    const { personRef } = await params;
    const body = await request.json();
    let result = null;
    if (shouldUseRemoteMutations()) {
      result = await postHostedMutation("/api/abwehr/mutations/person-record", session, {
        personRef,
        action: body.action || "patch",
        patch: body.patch || {},
        targetPersonRef: body.targetPersonRef,
        callsign: body.callsign,
        reason: body.reason,
      });
    } else if (body.action === "merge") {
      if (!hasCapability(session, "merge_people")) {
        return NextResponse.json({ error: "Forbidden." }, { status: 403 });
      }
      result = mergePeopleRecords({
        session,
        sourcePersonRef: personRef,
        targetPersonRef: body.targetPersonRef,
        reason: body.reason,
      });
    } else if (body.action === "split") {
      if (!hasCapability(session, "merge_people")) {
        return NextResponse.json({ error: "Forbidden." }, { status: 403 });
      }
      result = splitPersonRecord({
        session,
        personRef,
        callsign: body.callsign,
        reason: body.reason,
      });
    } else {
      result = mutatePersonRecord({
        session,
        personRef,
        patch: body.patch || {},
        reason: body.reason,
      });
    }
    const snapshot = await getDashboardSnapshot();
    const detail = getPersonDetailData(snapshot, body.action === "merge" ? body.targetPersonRef : personRef);
    return NextResponse.json({
      ok: true,
      noOp: Boolean(result?.noOp),
      message: result?.noOp ? "No dossier changes were applied." : body.action === "merge" ? "Dossiers merged." : body.action === "split" ? "Split dossier created." : "Dossier updated.",
      ...detail,
    });
  } catch (error) {
    return NextResponse.json({ error: error.message || "Dossier update failed." }, { status: 400 });
  }
}
