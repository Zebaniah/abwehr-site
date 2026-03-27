import Link from "next/link";
import LogoutButton from "../../components/logout-button";
import { getSession } from "../../lib/auth";

export default async function UnauthorizedPage() {
  const session = await getSession();
  const authMethod = session?.authMethod || session?.identity?.authMethod || "local";
  const isDiscord = authMethod === "discord";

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
            <p className="eyebrow">{isDiscord ? "Authentication Succeeded" : "No Linked Record"}</p>
            <h2>
              {isDiscord
                ? "Your Discord identity is authenticated, but this site account is not approved for privileged access yet."
                : "Your local login did not match an approved LUFT member profile."}
            </h2>
            <p className="lede">
              {isDiscord
                ? "Discord sign-in worked. Access is still blocked until an admin links or approves this identity against the LUFT personnel records."
                : "This site only grants access after an approved local login is matched to the LUFT personnel data. If this should be allowed, update the account mapping or approve the account manually first."}
            </p>
            <div className="hero-actions">
              <Link className="button button-secondary" href="/">
                Return Home
              </Link>
              <LogoutButton className="button button-danger" />
            </div>
          </div>

          <aside className="panel">
            <p className="eyebrow">Current Login</p>
            <h3>{session?.identity?.username || "Authenticated user"}</h3>
            <p className="muted">
              {isDiscord
                ? `Discord ${session?.identity?.discordUsername || session?.identity?.displayName || "identity"} is signed in but not cleared.`
                : "Update the local account list if this login should map to a different LUFT member record."}
            </p>
          </aside>
        </div>
      </section>
    </main>
  );
}
