import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { LanguageSwitcher } from "@/components/app/language-switcher";
import { getServerSessionContext } from "@/server/http/request-context";
import { getNotice } from "@/modules/privacy";
import { ConsentForm } from "./consent-form";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("consent"))("metaTitle") };
}
export const dynamic = "force-dynamic";

/** Shown at first sign-in, and again when the notice is replaced by a new version. */
export default async function ConsentPage() {
  const session = await getServerSessionContext();
  if (!session) redirect("/login");
  const notice = await getNotice(session.user.id);
  if (notice.accepted) redirect("/dashboard");
  const t = await getTranslations("consent");
  return (
    <main className="relative mx-auto max-w-2xl space-y-4 p-6">
      <LanguageSwitcher className="absolute top-4 right-4" />
      <h1 className="text-2xl font-semibold">{t("heading")}</h1>
      <p className="whitespace-pre-line">{notice.text}</p>
      <ConsentForm version={notice.version} />
    </main>
  );
}
