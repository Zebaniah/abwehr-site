import DashboardShell from "../../components/dashboard-shell";
import { requireCapabilitySession } from "../../lib/auth";
import { getDashboardSnapshot, getPeopleDashboard, getPersonDetailData } from "../../lib/dashboard-data";
import { hasCapability } from "../../lib/permissions";
import PeopleClient from "./people-client";

export default async function PeoplePage({ searchParams }) {
  const session = await requireCapabilitySession("view_people");
  const snapshot = await getDashboardSnapshot();
  const people = getPeopleDashboard(snapshot);
  const params = await searchParams;
  const selectedPersonId = String(params?.person || "").trim();
  const current = people.find((row) => row.personId === selectedPersonId) || people[0] || null;
  const detail = current ? getPersonDetailData(snapshot, current.personId) : null;

  return (
    <DashboardShell
      session={session}
      runtimeStatus={snapshot.runtimeStatus}
      pathname="/people"
      title="People"
      subtitle="Canonical dossiers for LUFT, foreign-force, unaffiliated, and unresolved identities with preserved callsign history."
    >
      {detail ? (
        <PeopleClient
          initialPeople={people}
          initialDetail={detail}
          canEditLinks={hasCapability(session, "edit_people_links")}
          canEditOps={hasCapability(session, "edit_people_ops")}
          canEditCore={hasCapability(session, "edit_people_core")}
          canMerge={hasCapability(session, "merge_people")}
        />
      ) : null}
    </DashboardShell>
  );
}
