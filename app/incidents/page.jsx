import DashboardShell from "../../components/dashboard-shell";
import { requireCapabilitySession } from "../../lib/auth";
import { getLocalRuntimeStatus } from "../../lib/repo-store";
import { hasCapability } from "../../lib/permissions";
import { getIncidentDetail, getValidationDashboardData } from "../../lib/validation-store";
import IncidentsClient from "./incidents-client";

export default async function IncidentsPage({ searchParams }) {
  const session = await requireCapabilitySession("view_incidents");
  const validation = getValidationDashboardData();
  const params = await searchParams;
  const selectedIncidentId = String(params?.incident || "").trim();
  const current = validation.incidents.find((row) => row.incidentId === selectedIncidentId) || validation.incidents[0] || null;
  const detail = current ? getIncidentDetail(current.incidentId) : null;

  return (
    <DashboardShell
      session={session}
      runtimeStatus={getLocalRuntimeStatus()}
      pathname="/incidents"
      title="Incidents"
      subtitle="Auto-detected and manually reviewed action incidents with source chat, rule checks, reviewers, and downstream effects."
    >
      {detail ? <IncidentsClient incidents={validation.incidents} initialDetail={detail} canReview={hasCapability(session, "review_incidents")} /> : null}
    </DashboardShell>
  );
}
