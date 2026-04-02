import DashboardShell from "../../../components/dashboard-shell";
import { SectionCard, SummaryGrid } from "../../../components/ui";
import { requireCapabilitySession } from "../../../lib/auth";
import { getPilotIntelSummaryData } from "../../../lib/dashboard-data";
import { getLocalRuntimeStatus } from "../../../lib/repo-store";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export default async function PilotIntelSummaryPage() {
  const session = await requireCapabilitySession("view_pilot_summary");
  const intel = await getPilotIntelSummaryData();

  return (
    <DashboardShell
      session={session}
      runtimeStatus={getLocalRuntimeStatus()}
      pathname="/intel/summary"
      title="Intel Summary"
      subtitle="Pilot-safe operational summary with recent ops events and territory posture."
    >
      <SectionCard eyebrow="Overview" title="Current operational picture">
        <SummaryGrid
          items={[
            { label: "LUFT territories", value: intel.summary.territoriesOwned },
            { label: "Active LUFT bases", value: intel.summary.activeBases },
            { label: "Bombed bases", value: intel.summary.bombedBases },
            { label: "Recent ops events", value: intel.recentEvents.length },
          ]}
        />
      </SectionCard>

      <div className="card-grid two-up">
        <SectionCard eyebrow="Recent Events" title="Latest operations changes">
          <div className="card-list">
            {intel.recentEvents.slice(0, 12).map((event) => (
              <article key={event.eventId || `${event.eventType}-${event.occurredAtUtc}`} className="object-card">
                <strong>{String(event.eventType || "ops").replaceAll("_", " ")}</strong>
                <p>{event.notes || event.subjectRefs?.icao || event.subjectRefs?.country || "Operational event"}</p>
              </article>
            ))}
          </div>
        </SectionCard>

        <SectionCard eyebrow="Territories" title="Territory changes">
          <div className="card-list">
            {intel.territories.slice(0, 12).map((row) => (
              <article key={row.country} className="object-card">
                <strong>{row.country}</strong>
                <p>{row.forceTag || row.currentOwnerTag || "Unknown"} · {row.ownerStatus || "unknown"}</p>
              </article>
            ))}
          </div>
        </SectionCard>
      </div>
    </DashboardShell>
  );
}
