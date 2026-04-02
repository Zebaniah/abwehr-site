import DashboardShell from "../../components/dashboard-shell";
import Link from "next/link";
import { SectionCard, SummaryGrid } from "../../components/ui";
import { requireCapabilitySession } from "../../lib/auth";
import { getIntelPageData } from "../../lib/dashboard-data";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export default async function IntelPage() {
  const session = await requireCapabilitySession("view_intel");
  const intelData = await getIntelPageData();
  const recentEvents = intelData.opsEvents.slice(0, 6);
  const watchedCountries = intelData.intel.territories.rows
    .filter((row) => row.ownerStatus === "hostile" || row.currentOwnerTag === "LUFT")
    .slice(0, 6);

  return (
    <DashboardShell
      session={session}
      runtimeStatus={intelData.runtimeStatus}
      pathname="/intel"
      title="Intel"
      subtitle="Command summary for live world state, recent operational change, and direct entry into the map workspace."
    >
      <SectionCard
        eyebrow="Primary Surface"
        title="Map workspace"
        actions={<Link className="button button-primary" href="/map">Open Map Workspace</Link>}
      >
        <p className="muted">
          The map is now the primary command surface. Use it for base and territory selection, in-map tool panels, live callsign tracking, and direct authorized edits.
        </p>
      </SectionCard>

      <SectionCard eyebrow="Live Picture" title="Current world summary">
        <SummaryGrid
          items={[
            { label: "Live players", value: intelData.intel.summary.playerCount },
            { label: "Bases", value: intelData.intel.summary.baseCount },
            { label: "Forces", value: intelData.intel.summary.forceCount },
            { label: "Chat rows", value: intelData.intel.summary.chatCount },
            { label: "Linked live", value: intelData.intel.summary.liveLinkedMembers },
            { label: "Feed time", value: intelData.intel.generatedAtUtc },
          ]}
        />
      </SectionCard>

      <div className="card-grid two-up">
        <SectionCard eyebrow="Recent Changes" title="Latest operational shifts">
          <div className="card-list">
            {recentEvents.map((event) => (
              <article key={event.eventId} className="object-card">
                <strong>{String(event.eventType || "").replaceAll("_", " ")}</strong>
                <p>{event.subjectRefs?.icao || event.subjectRefs?.country || event.notes || "Operational event"}</p>
              </article>
            ))}
          </div>
        </SectionCard>
        <SectionCard eyebrow="Priority Territories" title="Why LUFT should care">
          <div className="card-list">
            {watchedCountries.map((row) => (
              <article key={row.country} className="object-card">
                <strong>{row.country}</strong>
                <p>{row.currentOwnerTag} · {row.currentOwnerForce}</p>
              </article>
            ))}
          </div>
        </SectionCard>
      </div>
    </DashboardShell>
  );
}
