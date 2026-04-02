import DashboardShell from "../../components/dashboard-shell";
import { SectionCard, SummaryGrid } from "../../components/ui";
import { getSessionPreview } from "../../lib/auth";
import { getPublicLeaderboardData } from "../../lib/dashboard-data";

function formatHours(value) {
  const hours = Number(value || 0);
  return `${hours.toFixed(hours % 1 === 0 ? 0 : 1)}h`;
}

export const dynamic = "force-dynamic";
export const revalidate = 0;

export default async function LeaderboardPage() {
  const preview = await getSessionPreview();
  const rows = await getPublicLeaderboardData({ highlightedMemberId: preview?.member?.memberId || "" });

  return (
    <DashboardShell
      session={preview}
      pathname="/leaderboard"
      title="Patrol Leaderboard"
      subtitle="Public patrol standings sourced from canonical patrol totals."
    >
      <SectionCard eyebrow="Leaderboard" title="Current standings">
        <SummaryGrid
          items={[
            { label: "Tracked members", value: rows.length },
            { label: "Top pilot", value: rows[0]?.displayName || "Unknown" },
            { label: "Top hours", value: formatHours(rows[0]?.hours || 0) },
          ]}
        />
      </SectionCard>

      <SectionCard eyebrow="Standings" title="All-time patrol hours">
        <div className="card-list">
          {rows.map((row) => (
            <article key={row.memberId || row.rank} className={`object-card${row.isHighlighted ? " is-highlighted" : ""}`}>
              <strong>#{row.rank || "?"} {row.displayName}</strong>
              <p>{formatHours(row.hours)} · {row.minutes} minutes</p>
            </article>
          ))}
        </div>
      </SectionCard>
    </DashboardShell>
  );
}
