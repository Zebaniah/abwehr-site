import DashboardShell from "../../components/dashboard-shell";
import { SectionCard, SummaryGrid } from "../../components/ui";
import { requireCapabilitySession } from "../../lib/auth";
import { getDashboardSnapshot, getPersonnelDashboard, getPersonnelDetailData } from "../../lib/dashboard-data";
import { hasCapability } from "../../lib/permissions";
import PersonnelClient from "./personnel-client";

export default async function PersonnelPage({ searchParams }) {
  const session = await requireCapabilitySession("view_personnel");
  const snapshot = await getDashboardSnapshot();
  const personnel = getPersonnelDashboard(snapshot);
  const params = await searchParams;
  const selectedMemberId = String(params?.member || "").trim();
  const current = personnel.roster.find((row) => row.memberId === selectedMemberId) || personnel.roster[0] || null;
  const detail = current ? getPersonnelDetailData(snapshot, current.memberId) : null;
  const canEdit = hasCapability(session, "edit_personnel");

  return (
    <DashboardShell
      session={session}
      runtimeStatus={snapshot.runtimeStatus}
      pathname="/personnel"
      title="Personnel"
      subtitle="Internal LUFT roster visibility with incidents, promotions, activity, training, and watch flags."
    >
      <SectionCard eyebrow="Roster Snapshot" title="Internal personnel board">
        <SummaryGrid
          items={[
            { label: "Total", value: personnel.summary.total },
            { label: "In force", value: personnel.summary.inForce },
            { label: "On leave", value: personnel.summary.onLeave },
            { label: "On-hours", value: personnel.summary.onHours },
            { label: "Incidents", value: personnel.summary.incidents },
            { label: "Promotion queue", value: personnel.summary.promotionQueue },
          ]}
        />
      </SectionCard>
      {detail ? <PersonnelClient personnel={personnel} initialDetail={detail} canEdit={canEdit} /> : null}
    </DashboardShell>
  );
}
