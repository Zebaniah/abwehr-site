import Link from "next/link";
import { getPostLoginPath, getSession } from "../../lib/auth";

function getErrorMessage(error) {
  if (error === "invalid") return "Invalid username or password.";
  if (error === "pending") return "This account exists but is not approved yet.";
  if (error === "discord_failed") return "Discord authentication failed. Try again or use local credentials.";
  if (error === "discord_state") return "Discord sign-in expired or was interrupted. Start the sign-in flow again.";
  return "";
}

export default async function LoginPage({ searchParams }) {
  const session = await getSession();
  const params = await searchParams;
  const errorMessage = getErrorMessage(params?.error);

  return (
    <main className="page-shell">
      <section className="hero">
        <div className="topbar">
          <div className="brand">
            <div className="brand-crest">LA</div>
            <div>
              <p className="eyebrow">Manual Access</p>
              <h1>Abwehr Login</h1>
            </div>
          </div>
          <div className="status-pill">
            <span className="status-dot"></span>
            Manual approval required
          </div>
        </div>

        <div className="hero-grid">
          <div className="hero-copy">
            <p className="eyebrow">Dual Authentication</p>
            <h2>Sign in with local credentials or a linked Discord identity.</h2>
            <p className="lede">
              Both methods land in the same approval and member-linking model. Discord authentication does not grant access by itself; approval and linkage still control clearance.
            </p>
            <div className="hero-actions">
              <Link className="button button-secondary" href="/">
                Return Home
              </Link>
              <Link className="button button-primary" href="/api/auth/discord">
                Sign In With Discord
              </Link>
              {session ? (
                <Link className="button button-secondary" href={getPostLoginPath(session)}>
                  Enter Abwehr
                </Link>
              ) : null}
            </div>
          </div>

          <aside className="panel">
            <p className="eyebrow">Local Login</p>
            <h3>Approved accounts only</h3>
            <form className="auth-form" method="post" action="/api/auth/login">
              <label className="field">
                <span>Username</span>
                <input name="username" type="text" autoComplete="username" required />
              </label>
              <label className="field">
                <span>Password</span>
                <input name="password" type="password" autoComplete="current-password" required />
              </label>
              {errorMessage ? <p className="form-error">{errorMessage}</p> : null}
              <button className="button button-primary" type="submit">
                Sign In With Local Account
              </button>
            </form>
            <div className="divider-spacer" />
            <p className="muted">Discord login is supported for linked accounts and pending-access review. Local login remains available even if Discord OAuth is down.</p>
          </aside>
        </div>
      </section>
    </main>
  );
}
