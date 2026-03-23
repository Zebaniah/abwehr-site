import Link from "next/link";
import { getSession } from "../../lib/auth";

export default async function UnauthorizedPage() {
  const session = await getSession();

  return (
    <main className="page-shell">
      <section className="hero">
        <div className="topbar">
          <div className="brand">
            <div className="brand-crest">LA</div>
            <div>
              <p className="eyebrow">Access Blocked</p>
              <h1>Authorization failed</h1>
            </div>
          </div>
        </div>

        <div className="hero-grid">
          <div className="hero-copy">
            <p className="eyebrow">No Linked Record</p>
            <h2>Your Discord login did not match an approved LUFT member profile.</h2>
            <p className="lede">
              This site only grants access after Discord authentication is matched to the LUFT personnel data. If this should be allowed, your Discord account needs to be linked in the LUFT records first.
            </p>
            <div className="hero-actions">
              <Link className="button button-secondary" href="/">
                Return Home
              </Link>
              <Link className="button button-danger" href="/api/auth/logout">
                Log Out
              </Link>
            </div>
          </div>

          <aside className="panel">
            <p className="eyebrow">Current Login</p>
            <h3>{session?.discord?.username || "Authenticated user"}</h3>
            <p className="muted">
              Ask High Command to verify that your Discord account is linked to the correct LUFT member record.
            </p>
          </aside>
        </div>
      </section>
    </main>
  );
}
