import DashboardShell from "../../components/dashboard-shell";
import { requireCapabilitySession } from "../../lib/auth";
import { getCampaignSummaries, getDashboardSnapshot, getForceOptions, getTerritoryDetailData } from "../../lib/dashboard-data";
import { hasCapability } from "../../lib/permissions";
import CampaignClient from "../campaign/campaign-client";

export default async function TerritoriesPage({ searchParams }) {
  const session = await requireCapabilitySession("view_campaign");
  const snapshot = await getDashboardSnapshot();
  const campaigns = getCampaignSummaries(snapshot);
  const params = await searchParams;
  const selectedCountry = String(params?.country || "").trim();
  const current = campaigns.find((row) => row.country === selectedCountry) || campaigns[0] || null;
  const detail = current ? getTerritoryDetailData(snapshot, current.country) : null;
  const canEdit = hasCapability(session, "edit_territory_state");
  const forceOptions = getForceOptions(snapshot);

  return (
    <DashboardShell
      session={session}
      runtimeStatus={snapshot.runtimeStatus}
      pathname="/territories"
      title="Territories"
      subtitle="Country ownership, base posture, launch options, and command-side territory corrections."
    >
      {detail ? <CampaignClient initialCampaigns={campaigns} initialDetail={detail} forceOptions={forceOptions} canEdit={canEdit} basePath="/territories" /> : null}
    </DashboardShell>
  );
}
