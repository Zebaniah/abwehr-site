import Link from "next/link";
import { requireSession } from "../../lib/auth";

export default async function IntelPage() {
  const session = await requireSession();

  return (
    <main className="page-shell">
      <section className="hero">
        <div className="topbar">
          <div className="brand">
            <div className="brand-crest">LA</div>
            <div>
              <p className="eyebrow">Protected Area</p>
              <h1>Abwehr Intel Console</h1>
            </div>
          </div>
          <div className="hero-actions">
            <Link className="button button-secondary" href="/">
              Home
            </Link>
            <Link className="button button-danger" href="/api/auth/logout">
              Log Out
            </Link>
          </div>
        </div>

        <div className="hero-grid">
          <div className="hero-copy">
            <p className="eyebrow">Access Granted</p>
            <h2>Authenticated as a linked LUFT member.</h2>
            <p className="lede">
              This placeholder page confirms the protected route works. The next step is to replace these placeholders with the real map, ops, personnel, and sightings modules.
            </p>
          </div>

          <aside className="panel">
            <p className="eyebrow">Session Summary</p>
            <h3>{session.member.profile?.serverName || session.member.profile?.name || "Linked member"}</h3>
            <ul className="meta-list">
              <li>Account: {session.identity.username}</li>
              <li>Rank: {session.member.profile?.rank || "Unknown"}</li>
              <li>Squadron: {session.member.profile?.squadron || "Unassigned"}</li>
              <li>Clearance: {session.access.level}</li>
            </ul>
          </aside>
        </div>
      </section>
    </main>
  );
}
