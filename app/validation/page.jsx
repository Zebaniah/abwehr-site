import DashboardShell from "../../components/dashboard-shell";
import { requireCapabilitySession } from "../../lib/auth";
import { getDashboardSnapshot, getValidationDashboard } from "../../lib/dashboard-data";
import { hasCapability } from "../../lib/permissions";
import ValidationClient from "./validation-client";

export default async function ValidationPage({ searchParams }) {
  const session = await requireCapabilitySession("view_validation");
  const snapshot = await getDashboardSnapshot();
  const validation = getValidationDashboard(snapshot);
  const params = await searchParams;
  const selectedIncidentId = String(params?.incident || "").trim();
  return (
    <DashboardShell
      session={session}
      runtimeStatus={snapshot.runtimeStatus}
      pathname="/validation"
      title="Validation"
      subtitle="Forward-only auto-detected MRP action review queue with rule checks, evidence gaps, and dependency visibility."
    >
      <ValidationClient
        validation={validation}
        initialSelectedIncidentId={selectedIncidentId || validation.incidents[0]?.incidentId || ""}
        canReview={hasCapability(session, "review_incidents")}
      />
    </DashboardShell>
  );
}
