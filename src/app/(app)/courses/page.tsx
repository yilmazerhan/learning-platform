import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { getServerSessionContext } from "@/server/http/request-context";
import { loadAuthorizedUser } from "@/modules/authorization";
import { PageHeader } from "@/components/app/page-header";
import { CoursesView } from "./courses-view";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("courses");
  return { title: t("title") };
}

export default async function CoursesPage() {
  const t = await getTranslations("courses");
  const session = await getServerSessionContext();
  if (!session) redirect("/login");
  const authz = await loadAuthorizedUser(session.user.id);
  if (!authz.permissions.has("COURSE_VIEW")) notFound();

  return (
    <div>
      <PageHeader title={t("title")} breadcrumbs={[{ label: t("title") }]} />
      <CoursesView canCreate={authz.permissions.has("COURSE_EDIT")} />
    </div>
  );
}
