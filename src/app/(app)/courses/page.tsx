import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { getServerSessionContext } from "@/server/http/request-context";
import { loadAuthorizedUser } from "@/modules/authorization";
import { PageHeader } from "@/components/app/page-header";
import { CoursesView } from "./courses-view";

export const metadata: Metadata = { title: "Kurslarım" };

export default async function CoursesPage() {
  const session = await getServerSessionContext();
  if (!session) redirect("/login");
  const authz = await loadAuthorizedUser(session.user.id);
  if (!authz.permissions.has("COURSE_VIEW")) notFound();

  return (
    <div>
      <PageHeader title="Kurslarım" breadcrumbs={[{ label: "Kurslarım" }]} />
      <CoursesView canCreate={authz.permissions.has("COURSE_EDIT")} />
    </div>
  );
}
