import DashboardShell from "../../../components/dashboard-shell";
import { SectionCard, SummaryGrid } from "../../../components/ui";
import { requireCapabilitySession } from "../../../lib/auth";
import { getPilotPatrolHistory } from "../../../lib/dashboard-data";
import { getLocalRuntimeStatus } from "../../../lib/repo-store";

function formatHours(minutes) {
  return `${(Number(minutes || 0) / 60).toFixed(1)}h`;
}

export const dynamic = "force-dynamic";
export const revalidate = 0;

export default async function MyPatrolsPage() {
  const session = await requireCapabilitySession("view_pilot_patrols");
  const rows = getPilotPatrolHistory(session.member?.memberId || "");

  return (
    <DashboardShell
      session={session}
      runtimeStatus={getLocalRuntimeStatus()}
      pathname="/patrols/me"
      title="My Patrols"
      subtitle="Your own patrol history from canonical patrol logs."
    >
      <SectionCard eyebrow="Summary" title="Your recent history">
        <SummaryGrid
          items={[
            { label: "Patrols", value: rows.length },
            { label: "Effective hours", value: formatHours(rows.filter((row) => row.status === "effective").reduce((sum, row) => sum + Number(row.durationMinutes || 0), 0)) },
            { label: "Latest patrol", value: rows[0]?.patrolNumber || "None" },
          ]}
        />
      </SectionCard>

      <SectionCard eyebrow="Patrols" title="Canonical patrol log entries">
        <div className="card-list">
          {rows.map((row) => (
            <article key={row.patrolId} className="object-card">
              <strong>{row.patrolNumber}</strong>
              <p>{row.date || "unknown date"} · {row.durationMinutes} min / {formatHours(row.durationMinutes)} · {row.status}</p>
            </article>
          ))}
        </div>
      </SectionCard>
    </DashboardShell>
  );
}
