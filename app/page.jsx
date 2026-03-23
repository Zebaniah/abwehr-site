import Link from "next/link";
import { getSession } from "../lib/auth";

function rankAccessLabel(access) {
  if (access === "admin") return "High Command / admin clearance";
  if (access === "staff") return "Officer or staff clearance";
  if (access === "member") return "Member clearance";
  return "No linked LUFT clearance";
}

export default async function HomePage() {
  const session = await getSession();

  return (
    <main className="page-shell">
      <section className="hero">
        <div className="topbar">
          <div className="brand">
            <div className="brand-crest">LA</div>
            <div>
              <p className="eyebrow">Luftwaffe Intelligence Network</p>
              <h1>Luftwaffe Abwehr</h1>
            </div>
          </div>
          <div className="status-pill">
            <span className="status-dot"></span>
            Local account access enabled
          </div>
        </div>

        <div className="hero-grid">
          <div className="hero-copy">
            <p className="eyebrow">Protected Frontend</p>
            <h2>Access is granted by approved local accounts and LUFT member linkage.</h2>
            <p className="lede">
              The site is no longer meant to be publicly readable. Users authenticate with a local username and password, then the backend matches that approved account to LUFT records and decides what they are allowed to see.
            </p>
            <div className="hero-actions">
              {session ? (
                <>
                  <Link className="button button-primary" href="/intel">
                    Enter Abwehr
                  </Link>
                  <Link className="button button-secondary" href="/api/auth/logout">
                    Log Out
                  </Link>
                </>
              ) : (
                <Link className="button button-primary" href="/login">
                  Log In
                </Link>
              )}
            </div>
          </div>

          <aside className="panel">
            <p className="eyebrow">Authorization Model</p>
            <h3>Local auth is authentication. LUFT data is authorization.</h3>
            <ul className="access-list">
              <li>User signs in with a local username and password.</li>
              <li>Your approved login is matched to a LUFT member record.</li>
              <li>Permissions are derived from the linked member record.</li>
              <li>New accounts stay blocked until you approve them manually.</li>
            </ul>
          </aside>
        </div>
      </section>

      <section className="section access-grid">
        <article className="access-card">
          <p className="eyebrow">Unauthenticated</p>
          <h3>No access</h3>
          <p>Visitors who have not logged in should not be able to browse intelligence pages or map data.</p>
        </article>
        <article className="access-card">
          <p className="eyebrow">Authenticated but unlinked</p>
          <h3>Holding state</h3>
          <p>Users who log in with a local account but do not match a LUFT record get a denied state instead of access.</p>
        </article>
        <article className="access-card">
          <p className="eyebrow">Linked LUFT member</p>
          <h3>Role-based access</h3>
          <p>Members get permission tiers from their LUFT profile so the site can expose only the right intelligence surfaces.</p>
        </article>
      </section>

      <section className="section steps-grid">
        <article className="step-card">
          <p className="eyebrow">Step 1</p>
          <h3>Manual login</h3>
          <p>The login form posts credentials to the server, which verifies the stored password hash and creates the signed session cookie.</p>
        </article>
        <article className="step-card">
          <p className="eyebrow">Step 2</p>
          <h3>LUFT link resolution</h3>
          <p>The backend resolves the approved account against your canonical LUFT member files and computes the clearance tier.</p>
        </article>
        <article className="step-card">
          <p className="eyebrow">Step 3</p>
          <h3>Protected pages</h3>
          <p>Future pages like map, ops, personnel, and chat can each check the same session and allow or deny by tier.</p>
        </article>
      </section>

      {session ? (
        <section className="section panel">
          <p className="eyebrow">Current Session</p>
          <h3>Authenticated and linked</h3>
          <div className="summary-grid">
            <div className="summary-item">
              <span>Account</span>
              <strong>{session.identity.username}</strong>
            </div>
            <div className="summary-item">
              <span>Access</span>
              <strong>{rankAccessLabel(session.access.level)}</strong>
            </div>
            <div className="summary-item">
              <span>Member</span>
              <strong>{session.member.profile?.serverName || session.member.profile?.name || "Linked member"}</strong>
            </div>
            <div className="summary-item">
              <span>Rank</span>
              <strong>{session.member.profile?.rank || "Unknown"}</strong>
            </div>
          </div>
          <div className="tag-row">
            <span className="tag">memberId: {session.member.memberId}</span>
            <span className="tag">clearance: {session.access.level}</span>
          </div>
        </section>
      ) : null}
    </main>
  );
}
