import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { getServerSessionContext } from "@/server/http/request-context";
import { loadAuthorizedUser } from "@/modules/authorization";
import { PageHeader } from "@/components/app/page-header";
import { ReportsView } from "./reports-view";

export const metadata: Metadata = { title: "Raporlar" };

export default async function ReportsPage() {
  const session = await getServerSessionContext();
  if (!session) redirect("/login");
  const authz = await loadAuthorizedUser(session.user.id);
  if (!authz.permissions.has("REPORT_VIEW")) notFound();
  return (
    <div>
      <PageHeader title="Raporlar" breadcrumbs={[{ label: "Raporlar" }]} />
      <ReportsView />
    </div>
  );
}
