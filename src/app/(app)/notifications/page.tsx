import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getServerSessionContext } from "@/server/http/request-context";
import { getTranslations } from "next-intl/server";
import { PageHeader } from "@/components/app/page-header";
import { NotificationsView } from "@/components/app/notifications/notifications-view";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("notifications"))("title") };
}

export default async function NotificationsPage() {
  const sessionContext = await getServerSessionContext();
  if (!sessionContext) redirect("/login");
  const t = await getTranslations("notifications");

  return (
    <div>
      <PageHeader title={t("title")} breadcrumbs={[{ label: t("title") }]} />
      <NotificationsView />
    </div>
  );
}
