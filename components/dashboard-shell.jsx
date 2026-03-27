import Link from "next/link";
import LogoutButton from "./logout-button";
import { getRoleLabel, hasCapability } from "../lib/permissions";

const navItems = [
  { href: "/map", label: "Map", capability: "view_intel" },
  { href: "/intel", label: "Intel", capability: "view_intel" },
  { href: "/people", label: "People", capability: "view_people" },
  { href: "/validation", label: "Validation", capability: "view_validation" },
  { href: "/incidents", label: "Incidents", capability: "view_incidents" },
  { href: "/campaign", label: "Campaign", capability: "view_campaign" },
  { href: "/territories", label: "Territories", capability: "view_campaign" },
  { href: "/forces", label: "Forces", capability: "view_forces" },
  { href: "/bases", label: "Bases", capability: "view_bases" },
  { href: "/patrols", label: "Patrols", capability: "view_patrols" },
  { href: "/history", label: "History", capability: "view_history" },
  { href: "/personnel", label: "Personnel", capability: "view_personnel" },
  { href: "/admin", label: "Admin", capability: "view_admin" },
];

export default function DashboardShell({ session, title, subtitle, pathname, children, runtimeStatus = null }) {
  const visibleNav = navItems.filter((item) => hasCapability(session, item.capability));

  return (
    <main className="page-shell">
      <div className="dashboard-shell">
        <aside className="dashboard-sidebar panel">
          <div className="brand">
            <div className="brand-crest">LA</div>
            <div>
              <p className="eyebrow">Luftwaffe Abwehr</p>
              <h1>Command Surface</h1>
            </div>
          </div>

          <nav className="dashboard-nav">
            {visibleNav.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                className={`dashboard-nav-link${pathname === item.href ? " is-active" : ""}`}
              >
                {item.label}
              </Link>
            ))}
          </nav>

          <div className="dashboard-session">
            <p className="eyebrow">Current Access</p>
            <strong>{session.member?.displayName || session.identity.username}</strong>
            <span>{getRoleLabel(session.access.role)} clearance</span>
            <span>{session.member?.profile?.rank || "Unknown rank"}</span>
            <span>{(session.authMethod || session.identity?.authMethod || "local").toUpperCase()} auth</span>
          </div>

          <div className="dashboard-sidebar-actions">
            <LogoutButton />
          </div>
        </aside>

        <section className="dashboard-main">
          <header className="dashboard-header panel">
            <div>
              <p className="eyebrow">Internal Dashboard</p>
              <h2>{title}</h2>
              <p className="muted">{subtitle}</p>
            </div>
            <div className="tag-row">
              <span className="tag">{getRoleLabel(session.access.role)}</span>
              <span className="tag">{session.identity.username}</span>
              <span className="tag">{(session.authMethod || session.identity?.authMethod || "local").toUpperCase()}</span>
            </div>
          </header>
          {runtimeStatus?.degraded ? (
            <section className="panel runtime-status-banner">
              <p className="eyebrow">Degraded Runtime</p>
              <strong>{runtimeStatus.mode === "remote" ? "Hosted backend unavailable" : "Runtime degraded"}</strong>
              <p className="muted">{runtimeStatus.message}</p>
            </section>
          ) : null}
          {children}
        </section>
      </div>
    </main>
  );
}
