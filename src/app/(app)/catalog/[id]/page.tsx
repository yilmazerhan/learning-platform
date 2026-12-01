import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { BookOpen } from "lucide-react";
import { getServerSessionContext } from "@/server/http/request-context";
import { NotFoundError } from "@/server/http/handler";
import { loadAuthorizedUser } from "@/modules/authorization";
import { getCatalogCourse } from "@/modules/catalog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/app/page-header";
import { LEVEL_LABEL, formatDate, formatDuration } from "@/lib/format";
import { EnrollButton } from "./enroll-button";

export const metadata: Metadata = { title: "Kurs" };

/** A course's landing page: what it teaches, what it contains, and how to join. */
export default async function CatalogCoursePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const session = await getServerSessionContext();
  if (!session) redirect("/login");
  const { id } = await params;
  let course;
  try {
    course = await getCatalogCourse(
      await loadAuthorizedUser(session.user.id),
      id,
    );
  } catch (err) {
    if (err instanceof NotFoundError) notFound();
    throw err;
  }
  const e = course.enrollment;
  const overdue =
    e?.status === "ACTIVE" &&
    e.dueAt !== null &&
    new Date(e.dueAt) < new Date();

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <PageHeader
        title={course.title}
        breadcrumbs={[
          { label: "Katalog", href: "/catalog" },
          { label: course.title },
        ]}
      />
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <Badge variant="outline">{LEVEL_LABEL[course.level]}</Badge>
        {course.categoryName && (
          <Badge variant="secondary">{course.categoryName}</Badge>
        )}
        <span className="text-muted-foreground">
          {course.sectionCount} bölüm · {course.lessonCount} ders ·{" "}
          {formatDuration(course.durationSec)} · Eğitmen:{" "}
          {course.instructors.join(", ")}
        </span>
      </div>

      {e ? (
        <div
          role="status"
          className="bg-muted flex flex-wrap items-center gap-2 rounded-md border px-3 py-2 text-sm"
        >
          <Badge variant={e.status === "COMPLETED" ? "success" : "info"}>
            {e.status === "COMPLETED" ? "Tamamlandı" : "Kayıtlısınız"}
          </Badge>
          {e.source === "ASSIGNED" && <span>Bu eğitim size atandı.</span>}
          <Button asChild size="sm">
            <Link href={`/learn/${course.id}`}>
              {e.status === "COMPLETED" ? "Yeniden izle" : "Öğrenmeye devam et"}
            </Link>
          </Button>
          {e.dueAt && (
            <span
              className={overdue ? "text-destructive font-medium" : undefined}
            >
              Son tarih: {formatDate(e.dueAt)}
              {overdue ? " (geçti)" : ""}
            </span>
          )}
        </div>
      ) : (
        <EnrollButton courseId={course.id} />
      )}

      {course.description && (
        <p className="text-muted-foreground whitespace-pre-line">
          {course.description}
        </p>
      )}

      {course.outcomes.length > 0 && (
        <section
          aria-labelledby="outcomes"
          className="space-y-2 rounded-lg border p-4"
        >
          <h2 id="outcomes" className="text-lg font-semibold">
            Neler öğreneceksiniz
          </h2>
          <ul className="grid gap-1 sm:grid-cols-2">
            {course.outcomes.map((o) => (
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
        <ol className="space-y-3">
          {course.sections.map((s, i) => (
            <li key={s.id} className="rounded-lg border">
              <div className="bg-muted/40 flex items-center gap-2 px-3 py-2 font-medium">
                <BookOpen className="size-4" aria-hidden />
                Bölüm {i + 1}: {s.title}
              </div>
              <ul className="divide-y">
                {s.lessons.map((l) => (
                  <li
                    key={l.id}
                    className="flex justify-between px-3 py-2 text-sm"
                  >
                    <span>{l.title}</span>
                    {l.durationSec !== null && (
                      <span className="text-muted-foreground">
                        {formatDuration(l.durationSec)}
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ol>
      </section>
      <p className="text-muted-foreground text-xs">
        Geçme yüzdesi: %{course.passRate}
      </p>
    </div>
  );
}
