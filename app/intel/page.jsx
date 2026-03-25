import DashboardShell from "../../components/dashboard-shell";
import { SectionCard, SummaryGrid } from "../../components/ui";
import { requireCapabilitySession } from "../../lib/auth";
import { getDashboardSnapshot } from "../../lib/dashboard-data";
import IntelConsoleShell from "./intel-console-shell";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export default async function IntelPage() {
  const session = await requireCapabilitySession("view_intel");
  const snapshot = getDashboardSnapshot();
  const recentEvents = snapshot.opsEvents.slice(0, 6);
  const watchedCountries = snapshot.intel.territories.rows
    .filter((row) => row.ownerStatus === "hostile" || row.currentOwnerTag === "LUFT")
    .slice(0, 6);

  return (
    <DashboardShell
      session={session}
      pathname="/intel"
      title="Intel"
      subtitle="Real-time world picture with territory control, live sightings, force pressure, and selection-driven detail."
    >
      <SectionCard eyebrow="Live Picture" title="Current world summary">
        <SummaryGrid
          items={[
            { label: "Live players", value: snapshot.intel.summary.playerCount },
            { label: "Bases", value: snapshot.intel.summary.baseCount },
            { label: "Forces", value: snapshot.intel.summary.forceCount },
            { label: "Chat rows", value: snapshot.intel.summary.chatCount },
            { label: "Linked live", value: snapshot.intel.summary.liveLinkedMembers },
            { label: "Feed time", value: snapshot.intel.generatedAtUtc },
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

      <IntelConsoleShell initialSnapshot={snapshot.intel} />
    </DashboardShell>
  );
}
