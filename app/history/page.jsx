import DashboardShell from "../../components/dashboard-shell";
import Link from "next/link";
import { SectionCard, StatusChip } from "../../components/ui";
import { requireCapabilitySession } from "../../lib/auth";
import { getDashboardSnapshot, getHistoryFeed } from "../../lib/dashboard-data";

export default async function HistoryPage({ searchParams }) {
  const session = await requireCapabilitySession("view_history");
  const snapshot = await getDashboardSnapshot();
  const params = await searchParams;
  const items = getHistoryFeed(snapshot).filter((item) => {
    const base = String(params?.base || "").trim().toLowerCase();
    const country = String(params?.country || "").trim().toLowerCase();
    const force = String(params?.force || "").trim().toLowerCase();
    const type = String(params?.type || "").trim().toLowerCase();
    const blob = JSON.stringify(item).toLowerCase();
    if (base && !blob.includes(base)) return false;
    if (country && !blob.includes(country)) return false;
    if (force && !blob.includes(force)) return false;
    if (type && !blob.includes(type)) return false;
    return true;
  });

  return (
    <DashboardShell
      session={session}
      runtimeStatus={snapshot.runtimeStatus}
      pathname="/history"
      title="History"
      subtitle="Permanent operational record across authoritative ops events, patrol mutations, and site audit changes."
    >
      <SectionCard eyebrow="Event Stream" title="Searchable history">
        <div className="card-list">
          {items.slice(0, 120).map((item, index) => (
            <article key={`${item.kind}-${item.at}-${index}`} className="object-card">
              <div className="card-header-row">
                <strong>{item.title}</strong>
                <StatusChip tone={item.kind === "ops" ? "ok" : item.kind === "audit" ? "warn" : "neutral"}>{item.kind}</StatusChip>
              </div>
              <p>{item.summary}</p>
              <p className="muted">{item.at || "unknown time"}</p>
              {item.kind === "incident" ? <Link className="button-link" href={`/incidents?incident=${encodeURIComponent(item.event.incidentId)}`}>Open incident</Link> : null}
            </article>
          ))}
        </div>
      </SectionCard>
    </DashboardShell>
  );
}
