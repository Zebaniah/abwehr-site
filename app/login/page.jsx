import Link from "next/link";
import { getSession } from "../../lib/auth";

function getErrorMessage(error) {
  if (error === "invalid") return "Invalid username or password.";
  if (error === "pending") return "This account exists but is not approved yet.";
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
            <p className="eyebrow">Username And Password</p>
            <h2>Sign in with a local approved account.</h2>
            <p className="lede">
              Discord OAuth has been removed from this frontend. Access now comes from a local account list that you approve manually.
            </p>
            <div className="hero-actions">
              <Link className="button button-secondary" href="/">
                Return Home
              </Link>
              {session ? (
                <Link className="button button-primary" href="/intel">
                  Enter Abwehr
                </Link>
              ) : null}
            </div>
          </div>

          <aside className="panel">
            <p className="eyebrow">Login Form</p>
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
                Sign In
              </button>
            </form>
          </aside>
        </div>
      </section>
    </main>
  );
}
