import DashboardShell from "../../components/dashboard-shell";
import { requireCapabilitySession } from "../../lib/auth";
import { getDashboardSnapshot, getIncidentDetailData, getValidationDashboard } from "../../lib/dashboard-data";
import { hasCapability } from "../../lib/permissions";
import IncidentsClient from "./incidents-client";

export default async function IncidentsPage({ searchParams }) {
  const session = await requireCapabilitySession("view_incidents");
  const snapshot = await getDashboardSnapshot();
  const validation = getValidationDashboard(snapshot);
  const params = await searchParams;
  const selectedIncidentId = String(params?.incident || "").trim();
  const current = validation.incidents.find((row) => row.incidentId === selectedIncidentId) || validation.incidents[0] || null;
  const detail = current ? getIncidentDetailData(snapshot, current.incidentId) : null;

  return (
    <DashboardShell
      session={session}
      runtimeStatus={snapshot.runtimeStatus}
      pathname="/incidents"
      title="Incidents"
      subtitle="Auto-detected and manually reviewed action incidents with source chat, rule checks, reviewers, and downstream effects."
    >
      {detail ? <IncidentsClient incidents={validation.incidents} initialDetail={detail} canReview={hasCapability(session, "review_incidents")} /> : null}
    </DashboardShell>
  );
}
