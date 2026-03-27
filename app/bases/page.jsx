import DashboardShell from "../../components/dashboard-shell";
import { requireCapabilitySession } from "../../lib/auth";
import { getBaseDetailData, getBaseDirectory, getDashboardSnapshot, getForceOptions } from "../../lib/dashboard-data";
import { hasCapability } from "../../lib/permissions";
import BasesClient from "./bases-client";

export default async function BasesPage({ searchParams }) {
  const session = await requireCapabilitySession("view_bases");
  const snapshot = await getDashboardSnapshot();
  const bases = getBaseDirectory(snapshot);
  const params = await searchParams;
  const selectedBaseId = String(params?.base || "").trim();
  const ownerFilter = String(params?.owner || "").trim().toUpperCase();
  const bombedOnly = String(params?.bombed || "") === "1";
  const filtered = bases.filter((base) => {
    if (ownerFilter && base.currentOwnerTag !== ownerFilter) return false;
    if (bombedOnly && !base.isBombed) return false;
    return true;
  });
  const current = filtered.find((base) => base.baseId === selectedBaseId || base.icao === selectedBaseId) || filtered[0] || null;
  const detail = current ? getBaseDetailData(snapshot, current.baseId) : null;
  const forceOptions = getForceOptions(snapshot);
  const canEdit = hasCapability(session, "edit_base_state");

  return (
    <DashboardShell
      session={session}
      runtimeStatus={snapshot.runtimeStatus}
      pathname="/bases"
      title="Bases"
      subtitle="Base-centric operational status with owner, damage, nearest launch, and recent changes."
    >
      {detail ? (
        <BasesClient
          initialBases={filtered}
          initialDetail={detail}
          forceOptions={forceOptions}
          canEdit={canEdit}
        />
      ) : null}
    </DashboardShell>
  );
}
