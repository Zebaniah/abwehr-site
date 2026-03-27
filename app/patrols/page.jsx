import DashboardShell from "../../components/dashboard-shell";
import { SectionCard, SummaryGrid } from "../../components/ui";
import { requireCapabilitySession } from "../../lib/auth";
import { getDashboardSnapshot, getPatrolDashboard, getPatrolDetailData } from "../../lib/dashboard-data";
import { hasCapability } from "../../lib/permissions";
import PatrolsClient from "./patrols-client";

export default async function PatrolsPage({ searchParams }) {
  const session = await requireCapabilitySession("view_patrols");
  const snapshot = await getDashboardSnapshot();
  const patrols = getPatrolDashboard(snapshot);
  const params = await searchParams;
  const selectedPatrolId = String(params?.patrol || "").trim();
  const current = patrols.recentPatrols.find((row) => row.patrolId === selectedPatrolId) || patrols.recentPatrols[0] || null;
  const detail = current ? getPatrolDetailData(snapshot, current.patrolId) : null;
  const canEdit = hasCapability(session, "edit_patrols");

  return (
    <DashboardShell
      session={session}
      runtimeStatus={snapshot.runtimeStatus}
      pathname="/patrols"
      title="Patrols"
      subtitle="Readable mission view of active patrols, recent patrols, totals, and patrol anomalies."
    >
      <SectionCard eyebrow="Patrol Snapshot" title="Mission dashboard">
        <SummaryGrid
          items={[
            { label: "Active patrols", value: patrols.activePatrols.length },
            { label: "Recent patrols", value: patrols.recentPatrols.length },
            { label: "Longest patrols", value: patrols.longestPatrols.length },
            { label: "Anomalies", value: patrols.anomalies.length },
          ]}
        />
      </SectionCard>
      {detail ? <PatrolsClient patrols={patrols} initialDetail={detail} canEdit={canEdit} /> : null}
    </DashboardShell>
  );
}
