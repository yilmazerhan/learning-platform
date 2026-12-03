import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { getServerSessionContext } from "@/server/http/request-context";
import { loadAuthorizedUser } from "@/modules/authorization";
import { PageHeader } from "@/components/app/page-header";
import { AssignmentsView } from "./assignments-view";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("assignments");
  return { title: t("title") };
}

export default async function AssignmentsPage() {
  const t = await getTranslations("assignments");
  const session = await getServerSessionContext();
  if (!session) redirect("/login");
  const authz = await loadAuthorizedUser(session.user.id);
  if (!authz.permissions.has("ENROLLMENT_ASSIGN")) notFound();
  return (
    <div>
      <PageHeader title={t("title")} breadcrumbs={[{ label: t("title") }]} />
      <AssignmentsView />
    </div>
  );
}
