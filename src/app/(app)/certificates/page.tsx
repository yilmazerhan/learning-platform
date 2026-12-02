import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getServerSessionContext } from "@/server/http/request-context";
import { loadAuthorizedUser } from "@/modules/authorization";
import { PageHeader } from "@/components/app/page-header";
import { CertificatesView } from "./certificates-view";

export const metadata: Metadata = { title: "Sertifikalar" };

export default async function CertificatesPage() {
  const session = await getServerSessionContext();
  if (!session) redirect("/login");
  const authz = await loadAuthorizedUser(session.user.id);
  return (
    <div>
      <PageHeader
        title="Sertifikalar"
        breadcrumbs={[{ label: "Sertifikalar" }]}
      />
      <CertificatesView
        canSeeRegister={authz.permissions.has("COURSE_VIEW")}
        canRevoke={authz.permissions.has("COURSE_MANAGE_ALL")}
      />
    </div>
  );
}
