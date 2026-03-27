import DashboardShell from "../../components/dashboard-shell";
import { SectionCard } from "../../components/ui";
import { requireCapabilitySession } from "../../lib/auth";
import { getAdminDashboard, getDashboardSnapshot } from "../../lib/dashboard-data";

export default async function AdminPage({ searchParams }) {
  const session = await requireCapabilitySession("view_admin");
  const snapshot = await getDashboardSnapshot();
  const admin = getAdminDashboard(snapshot);
  const params = await searchParams;
  const selectedMessage = String(params?.status || "").trim();

  return (
    <DashboardShell
      session={session}
      runtimeStatus={snapshot.runtimeStatus}
      pathname="/admin"
      title="Admin"
      subtitle="Controlled operational edits, account state, and audit-backed admin workflows."
    >
      {selectedMessage ? (
        <SectionCard eyebrow="Status" title="Last action">
          <p>{selectedMessage}</p>
        </SectionCard>
      ) : null}

      <div className="card-grid two-up">
        <SectionCard eyebrow="Base State Workflow" title="Record an operational base change">
          <form className="auth-form" action="/api/admin/base-mutation" method="post">
            <label className="field">
              <span>Base ICAO or ID</span>
              <input name="baseRef" required />
            </label>
            <label className="field">
              <span>Action</span>
              <select name="action" defaultValue="mark_bombed">
                <option value="mark_bombed">Mark bombed</option>
                <option value="mark_repaired">Mark repaired</option>
                <option value="change_owner">Change owner</option>
                <option value="set_fob">Set FOB expiry</option>
                <option value="clear_fob">Clear FOB</option>
              </select>
            </label>
            <label className="field">
              <span>Owner tag</span>
              <input name="ownerTag" placeholder="Only needed for owner change" />
            </label>
            <label className="field">
              <span>FOB expiry UTC</span>
              <input name="fobExpiryUtc" placeholder="2026-03-31T18:00:00Z" />
            </label>
            <label className="field">
              <span>Reason</span>
              <input name="reason" required />
            </label>
            <button className="button button-primary" type="submit">Record change</button>
          </form>
        </SectionCard>

        <SectionCard eyebrow="Notes" title="Add an annotation">
          <form className="auth-form" action="/api/admin/note" method="post">
            <label className="field">
              <span>Target type</span>
              <select name="targetType" defaultValue="base">
                <option value="base">Base</option>
                <option value="force">Force</option>
                <option value="country">Country</option>
                <option value="member">Member</option>
                <option value="patrol">Patrol</option>
              </select>
            </label>
            <label className="field">
              <span>Target ID</span>
              <input name="targetId" required />
            </label>
            <label className="field">
              <span>Visibility</span>
              <select name="visibility" defaultValue="internal">
                <option value="internal">Internal</option>
                <option value="command">Command</option>
                <option value="admin">Admin</option>
              </select>
            </label>
            <label className="field">
              <span>Note</span>
              <input name="note" required />
            </label>
            <button className="button button-primary" type="submit">Add note</button>
          </form>
        </SectionCard>
      </div>

      <SectionCard eyebrow="Operations Event" title="Create a manual operations event">
        <form className="auth-form" action="/api/admin/operations-event" method="post">
          <div className="card-grid two-up">
            <label className="field">
              <span>Event type</span>
              <input name="eventType" placeholder="base_captured" required />
            </label>
            <label className="field">
              <span>Occurred at UTC</span>
              <input name="occurredAtUtc" placeholder="2026-03-24T20:00:00Z" />
            </label>
            <label className="field">
              <span>Scope</span>
              <input name="scope" placeholder="base" />
            </label>
            <label className="field">
              <span>Base ID</span>
              <input name="baseId" />
            </label>
            <label className="field">
              <span>ICAO</span>
              <input name="icao" />
            </label>
            <label className="field">
              <span>Country</span>
              <input name="country" />
            </label>
            <label className="field">
              <span>Force</span>
              <input name="force" />
            </label>
            <label className="field">
              <span>Member ID</span>
              <input name="memberId" />
            </label>
            <label className="field field-full">
              <span>Summary</span>
              <input name="summary" required />
            </label>
            <label className="field field-full">
              <span>Details</span>
              <input name="details" />
            </label>
            <label className="field field-full">
              <span>Reason / note</span>
              <input name="reason" required />
            </label>
          </div>
          <button className="button button-primary" type="submit">Record operations event</button>
        </form>
      </SectionCard>

      <SectionCard eyebrow="Accounts" title="Website account state">
        <div className="card-grid three-up">
          {admin.users.map((user) => (
            <article key={user.username} className="object-card">
              <strong>{user.username}</strong>
              <p>{user.memberLookup || "no member link"}</p>
              <p className="muted">
                {user.approved ? "approved" : "pending"} · {user.siteRole || "derived"} ·
                {" "}{user.authAvailability?.local ? "local" : "no-local"} /
                {" "}{user.authAvailability?.discord ? "discord" : "no-discord"}
              </p>
              <p className="muted">
                {user.discordUserId ? `Discord ${user.discordUsername || user.discordGlobalName || user.discordUserId}` : "Discord not linked"}
              </p>
              <form className="mini-form" action="/api/admin/account-state" method="post">
                <input type="hidden" name="username" value={user.username} />
                <label className="field">
                  <span>Member link</span>
                  <input name="memberLookup" defaultValue={user.memberLookup || ""} />
                </label>
                <label className="field">
                  <span>Role</span>
                  <select name="siteRole" defaultValue={user.siteRole || "intel"}>
                    <option value="viewer">Viewer</option>
                    <option value="intel">Intel</option>
                    <option value="ops">Ops</option>
                    <option value="command">Command</option>
                    <option value="admin">Admin</option>
                  </select>
                </label>
                <label className="intel-toggle"><input type="checkbox" name="approved" defaultChecked={Boolean(user.approved)} />Approved</label>
                <label className="field">
                  <span>Discord user ID</span>
                  <input name="discordUserId" defaultValue={user.discordUserId || ""} />
                </label>
                <label className="field">
                  <span>Discord username</span>
                  <input name="discordUsername" defaultValue={user.discordUsername || ""} />
                </label>
                <label className="field">
                  <span>Discord display</span>
                  <input name="discordGlobalName" defaultValue={user.discordGlobalName || ""} />
                </label>
                <label className="field">
                  <span>Reason</span>
                  <input name="reason" required />
                </label>
                <button className="button button-secondary" type="submit">Save</button>
              </form>
            </article>
          ))}
        </div>
      </SectionCard>
    </DashboardShell>
  );
}
