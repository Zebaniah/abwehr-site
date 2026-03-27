import DashboardShell from "../../components/dashboard-shell";
import { requireCapabilitySession } from "../../lib/auth";
import { getDashboardSnapshot } from "../../lib/dashboard-data";
import { hasCapability } from "../../lib/permissions";
import IntelConsoleShell from "../intel/intel-console-shell";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export default async function MapPage() {
  const session = await requireCapabilitySession("view_intel");
  const snapshot = await getDashboardSnapshot();
  const editCapabilities = {
    canEditBaseState: hasCapability(session, "edit_base_state"),
    canEditTerritoryState: hasCapability(session, "edit_territory_state"),
  };

  return (
    <DashboardShell
      session={session}
      runtimeStatus={snapshot.runtimeStatus}
      pathname="/map"
      title="Map Workspace"
      subtitle="Primary command surface for live intel, territory control, base posture, and in-map operational edits."
    >
      <IntelConsoleShell
        initialSnapshot={snapshot.intel}
        initialOpsEvents={snapshot.opsEvents.slice(0, 12)}
        editCapabilities={editCapabilities}
      />
    </DashboardShell>
  );
}
