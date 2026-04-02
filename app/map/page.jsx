import DashboardShell from "../../components/dashboard-shell";
import { getSessionPreview, requireCapabilitySession } from "../../lib/auth";
import { getMapWorkspaceData } from "../../lib/dashboard-data";
import { hasCapability } from "../../lib/permissions";
import IntelConsoleShell from "../intel/intel-console-shell";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export default async function MapPage() {
  const preview = await getSessionPreview();
  const isPrivileged = hasCapability(preview, "view_intel");
  const session = isPrivileged ? await requireCapabilitySession("view_intel") : preview;
  const mapData = await getMapWorkspaceData({ audience: isPrivileged ? "internal" : "public" });
  const editCapabilities = {
    canEditBaseState: isPrivileged && hasCapability(session, "edit_base_state"),
    canEditTerritoryState: isPrivileged && hasCapability(session, "edit_territory_state"),
  };

  return (
    <DashboardShell
      session={session}
      runtimeStatus={mapData.runtimeStatus}
      pathname="/map"
      title={isPrivileged ? "Map Workspace" : "Public Map"}
      subtitle={isPrivileged
        ? "Primary command surface for live intel, territory control, base posture, and in-map operational edits."
        : "Live public map of territory control, base posture, and visible player positions."}
    >
      <IntelConsoleShell
        initialSnapshot={mapData.intel}
        initialOpsEvents={mapData.opsEvents}
        editCapabilities={editCapabilities}
      />
    </DashboardShell>
  );
}
