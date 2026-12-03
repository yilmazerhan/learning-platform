import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { getServerSessionContext } from "@/server/http/request-context";
import { NotFoundError } from "@/server/http/handler";
import { loadAuthorizedUser } from "@/modules/authorization";
import { getLearning } from "@/modules/progress";
import { LearnView } from "./learn-view";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("learn");
  return { title: t("title") };
}

/** The main screen for participants: curriculum on the left, the lesson in the middle. */
export default async function LearnPage({
  params,
  searchParams,
}: {
  params: Promise<{ courseId: string }>;
  searchParams: Promise<{ lesson?: string }>;
}) {
  const session = await getServerSessionContext();
  if (!session) redirect("/login");
  const { courseId } = await params;
  const { lesson } = await searchParams;
  let learning;
  try {
    learning = await getLearning(
      await loadAuthorizedUser(session.user.id),
      courseId,
    );
  } catch (err) {
    if (err instanceof NotFoundError) notFound();
    throw err;
  }
  return (
    <LearnView
      initial={learning}
      initialLessonId={lesson ?? null}
      watermark={session.user.displayName}
    />
  );
}
