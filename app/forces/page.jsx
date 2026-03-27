import DashboardShell from "../../components/dashboard-shell";
import { requireCapabilitySession } from "../../lib/auth";
import { getDashboardSnapshot, getForceDetailData, getForceProfiles } from "../../lib/dashboard-data";
import { hasCapability } from "../../lib/permissions";
import ForcesClient from "./forces-client";

export default async function ForcesPage({ searchParams }) {
  const session = await requireCapabilitySession("view_forces");
  const snapshot = await getDashboardSnapshot();
  const forces = getForceProfiles(snapshot);
  const params = await searchParams;
  const selectedTag = String(params?.tag || "").trim().toUpperCase();
  const current = forces.find((row) => row.tag === selectedTag) || forces[0] || null;
  const detail = current ? getForceDetailData(snapshot, current.tag) : null;
  const canEdit = hasCapability(session, "edit_force_registry");

  return (
    <DashboardShell
      session={session}
      runtimeStatus={snapshot.runtimeStatus}
      pathname="/forces"
      title="Forces"
      subtitle="Canonical force profiles with territories, bases, live presence, and recent activity."
    >
      {detail ? <ForcesClient initialForces={forces} initialDetail={detail} canEdit={canEdit} /> : null}
    </DashboardShell>
  );
}
