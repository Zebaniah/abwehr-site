import DashboardShell from "../../components/dashboard-shell";
import { SectionCard, SummaryGrid } from "../../components/ui";
import { getSessionPreview } from "../../lib/auth";
import { getPublicOpsSummaryData } from "../../lib/dashboard-data";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export default async function OpsSummaryPage() {
  const preview = await getSessionPreview();
  const ops = await getPublicOpsSummaryData();

  return (
    <DashboardShell
      session={preview}
      pathname="/ops"
      title="Operations Summary"
      subtitle="Current public operational posture across territories, bases, and tracked forces."
    >
      <SectionCard eyebrow="Summary" title="Current state">
        <SummaryGrid
          items={[
            { label: "LUFT territories", value: ops.summary.territoriesOwned },
            { label: "Active LUFT bases", value: ops.summary.activeBases },
            { label: "Bombed bases", value: ops.summary.bombedBases },
            { label: "Tracked forces", value: ops.summary.trackedForces },
          ]}
        />
      </SectionCard>

      <div className="card-grid two-up">
        <SectionCard eyebrow="Territories" title="Owned territories">
          <div className="card-list">
            {ops.territories.slice(0, 20).map((row) => (
              <article key={row.country} className="object-card">
                <strong>{row.country}</strong>
                <p>{row.forceTag || row.currentOwnerTag || "Unknown"} · {row.ownerStatus || "unknown"}</p>
              </article>
            ))}
          </div>
        </SectionCard>

        <SectionCard eyebrow="Bases" title="Base posture">
          <div className="card-list">
            {ops.bases.slice(0, 20).map((row) => (
              <article key={row.baseId || row.icao} className="object-card">
                <strong>{row.icao || row.baseId} · {row.name || "Unknown base"}</strong>
                <p>{row.currentOwnerTag || "Unknown"} · {row.isBombed ? "bombed" : (row.statusText || "operational")}</p>
              </article>
            ))}
          </div>
        </SectionCard>
      </div>
    </DashboardShell>
  );
}
