import { getServerSessionContext } from "@/server/http/request-context";
import { redirect } from "next/navigation";
import { PageHeader } from "@/components/app/page-header";

export default async function DashboardPage() {
  const sessionContext = await getServerSessionContext();
  if (!sessionContext) redirect("/login");

  return (
    <div>
      <PageHeader
        title={`Hoş geldiniz, ${sessionContext.user.firstName}`}
        breadcrumbs={[{ label: "Ana sayfa" }]}
      />
      <p className="text-muted-foreground text-sm">
        Atanan ve devam eden eğitimleriniz burada görünecek.
      </p>
    </div>
  );
}
