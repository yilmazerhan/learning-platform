import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getServerSessionContext } from "@/server/http/request-context";
import { getNotice } from "@/modules/privacy";
import { ConsentForm } from "./consent-form";

export const metadata: Metadata = { title: "Aydınlatma metni" };
export const dynamic = "force-dynamic";

/** Shown at first sign-in, and again when the notice is replaced by a new version. */
export default async function ConsentPage() {
  const session = await getServerSessionContext();
  if (!session) redirect("/login");
  const notice = await getNotice(session.user.id);
  if (notice.accepted) redirect("/dashboard");
  return (
    <main className="mx-auto max-w-2xl space-y-4 p-6">
      <h1 className="text-2xl font-semibold">
        Kişisel verilerin korunması aydınlatma metni
      </h1>
      <p className="whitespace-pre-line">{notice.text}</p>
      <ConsentForm version={notice.version} />
    </main>
  );
}
