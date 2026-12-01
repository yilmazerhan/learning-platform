import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { BookOpen, ChevronLeft } from "lucide-react";
import { getServerSessionContext } from "@/server/http/request-context";
import { ForbiddenError, loadAuthorizedUser } from "@/modules/authorization";
import { getCourse } from "@/modules/catalog";
import { NotFoundError } from "@/server/http/handler";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { config } from "@/server/config";
import { PreviewLessonList } from "./lesson-player";

export const metadata: Metadata = { title: "Kurs önizleme" };

const LEVEL: Record<string, string> = {
  BEGINNER: "Başlangıç",
  INTERMEDIATE: "Orta",
  ADVANCED: "İleri",
};

/** The course as a participant will see its landing page, so an instructor can check it before it goes out. */
export default async function PreviewPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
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
        <span>Önizleme: katılımcılar kursu böyle görecek.</span>
        <Button variant="ghost" size="sm" asChild>
          <Link href={`/courses/${course.id}/edit`}>
            <ChevronLeft aria-hidden /> Düzenlemeye dön
          </Link>
        </Button>
      </div>

      <header className="space-y-2">
        <h1 className="text-3xl font-semibold">{v.title}</h1>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <Badge variant="outline">{LEVEL[v.level]}</Badge>
          <span className="text-muted-foreground">
            {course.sections.length} bölüm · {lessonCount} ders · Eğitmen:{" "}
            {course.instructors.map((i) => i.displayName).join(", ")}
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
            Neler öğreneceksiniz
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
          Müfredat
        </h2>
        {course.sections.length === 0 ? (
          <p className="text-muted-foreground text-sm">
            Henüz müfredat eklenmedi.
          </p>
        ) : (
          <ol className="space-y-3">
            {course.sections.map((s, i) => (
              <li key={s.id} className="rounded-lg border">
                <div className="bg-muted/40 flex items-center gap-2 px-3 py-2 font-medium">
                  <BookOpen className="size-4" aria-hidden />
                  Bölüm {i + 1}: {s.title}
                </div>
                {s.lessons.length === 0 ? (
                  <p className="text-muted-foreground px-3 py-2 text-sm">
                    Bu bölümde henüz ders yok.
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
        Geçme yüzdesi: %{v.passRate}
        {v.restricted
          ? " · Kursu yalnızca seçili departman ve gruplar görür."
          : ""}
      </p>
    </div>
  );
}
