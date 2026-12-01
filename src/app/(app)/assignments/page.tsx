import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { getServerSessionContext } from "@/server/http/request-context";
import { loadAuthorizedUser } from "@/modules/authorization";
import { PageHeader } from "@/components/app/page-header";
import { AssignmentsView } from "./assignments-view";

export const metadata: Metadata = { title: "Atamalar" };

export default async function AssignmentsPage() {
  const session = await getServerSessionContext();
  if (!session) redirect("/login");
  const authz = await loadAuthorizedUser(session.user.id);
  if (!authz.permissions.has("ENROLLMENT_ASSIGN")) notFound();
  return (
    <div>
      <PageHeader title="Atamalar" breadcrumbs={[{ label: "Atamalar" }]} />
      <AssignmentsView />
    </div>
  );
}
