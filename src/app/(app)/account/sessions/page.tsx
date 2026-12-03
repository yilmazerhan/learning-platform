import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { PageHeader } from "@/components/app/page-header";
import { SessionsList } from "./sessions-list";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("account.sessions"))("metaTitle") };
}

export default async function SessionsPage() {
  const t = await getTranslations("account.sessions");
  return (
    <div>
      <PageHeader title={t("title")} breadcrumbs={[{ label: t("title") }]} />
      <SessionsList />
    </div>
  );
}
