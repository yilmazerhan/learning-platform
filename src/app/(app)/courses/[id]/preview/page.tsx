import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { BookOpen, ChevronLeft } from "lucide-react";
import { getServerSessionContext } from "@/server/http/request-context";
import { ForbiddenError, loadAuthorizedUser } from "@/modules/authorization";
import { getCourse } from "@/modules/catalog";
import { NotFoundError } from "@/server/http/handler";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { config } from "@/server/config";
import { PreviewLessonList } from "./lesson-player";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("preview");
  return { title: t("metaTitle") };
}

/** The course as a participant will see its landing page, so an instructor can check it before it goes out. */
export default async function PreviewPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const t = await getTranslations("preview");
  const session = await getServerSessionContext();
  if (!session) redirect("/login");
  const authz = await loadAuthorizedUser(session.user.id);
  const { id } = await params;

  let course;
  try {
    course = await getCourse(authz, id);
  } catch (err) {
    if (err instanceof ForbiddenError || err instanceof NotFoundError)
      notFound();
    throw err;
  }
  const v = course.version;
  const lessonCount = course.sections.reduce((n, s) => n + s.lessons.length, 0);

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div className="bg-muted flex items-center justify-between rounded-md border px-3 py-2 text-sm">
        <span>{t("banner")}</span>
        <Button variant="ghost" size="sm" asChild>
          <Link href={`/courses/${course.id}/edit`}>
            <ChevronLeft aria-hidden /> {t("backToEdit")}
          </Link>
        </Button>
      </div>

      <header className="space-y-2">
        <h1 className="text-3xl font-semibold">{v.title}</h1>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <Badge variant="outline">{t(`level.${v.level}`)}</Badge>
          <span className="text-muted-foreground">
            {t("summary", {
              sections: course.sections.length,
              lessons: lessonCount,
              names: course.instructors.map((i) => i.displayName).join(", "),
            })}
          </span>
        </div>
        {v.description && (
          <p className="text-muted-foreground whitespace-pre-line">
            {v.description}
          </p>
        )}
      </header>

      {v.outcomes.length > 0 && (
        <section
          aria-labelledby="outcomes"
          className="space-y-2 rounded-lg border p-4"
        >
          <h2 id="outcomes" className="text-lg font-semibold">
            {t("outcomesHeading")}
          </h2>
          <ul className="grid gap-1 sm:grid-cols-2">
            {v.outcomes.map((o) => (
              <li key={o} className="text-sm">
                ✓ {o}
              </li>
            ))}
          </ul>
        </section>
      )}

      <section aria-labelledby="curriculum" className="space-y-3">
        <h2 id="curriculum" className="text-lg font-semibold">
          {t("curriculum")}
        </h2>
        {course.sections.length === 0 ? (
          <p className="text-muted-foreground text-sm">{t("noCurriculum")}</p>
        ) : (
          <ol className="space-y-3">
            {course.sections.map((s, i) => (
              <li key={s.id} className="rounded-lg border">
                <div className="bg-muted/40 flex items-center gap-2 px-3 py-2 font-medium">
                  <BookOpen className="size-4" aria-hidden />
                  {t("sectionHeading", { n: i + 1, title: s.title })}
                </div>
                {s.lessons.length === 0 ? (
                  <p className="text-muted-foreground px-3 py-2 text-sm">
                    {t("noLessons")}
                  </p>
                ) : (
                  <PreviewLessonList
                    watermark={session.user.displayName}
                    maxRate={config.WATCH_MAX_RATE}
                    lessons={s.lessons.map((l) => ({
                      id: l.id,
                      title: l.title,
                      videoId: l.video?.id ?? null,
                      ready: l.video?.status === "READY",
                    }))}
                  />
                )}
              </li>
            ))}
          </ol>
        )}
      </section>

      <p className="text-muted-foreground text-xs">
        {v.restricted
          ? t("passRateRestricted", { rate: v.passRate })
          : t("passRate", { rate: v.passRate })}
      </p>
    </div>
  );
}
