import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { getServerSessionContext } from "@/server/http/request-context";
import { loadAuthorizedUser } from "@/modules/authorization";
import { PageHeader } from "@/components/app/page-header";
import { ReportsView } from "./reports-view";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("reports");
  return { title: t("title") };
}

export default async function ReportsPage() {
  const t = await getTranslations("reports");
  const session = await getServerSessionContext();
  if (!session) redirect("/login");
  const authz = await loadAuthorizedUser(session.user.id);
  if (!authz.permissions.has("REPORT_VIEW")) notFound();
  return (
    <div>
      <PageHeader title={t("title")} breadcrumbs={[{ label: t("title") }]} />
      <ReportsView />
    </div>
  );
}
