import Link from "next/link";
import { redirect } from "next/navigation";
import { getServerSessionContext } from "@/server/http/request-context";
import { loadAuthorizedUser } from "@/modules/authorization";
import { homeFeed, type EnrollmentDto } from "@/modules/enrollment";
import { Badge } from "@/components/ui/badge";
import { PageHeader } from "@/components/app/page-header";
import { LEVEL_LABEL, formatDate } from "@/lib/format";

function CourseRow({ e }: { e: EnrollmentDto }) {
  return (
    <li className="flex flex-wrap items-center justify-between gap-2 py-2">
      <Link
        href={`/learn/${e.courseId}`}
        className="font-medium hover:underline"
      >
        {e.courseTitle}
      </Link>
      <span className="flex items-center gap-2 text-sm">
        <span className="text-muted-foreground">%{e.progressPercent}</span>
        {e.overdue && <Badge variant="destructive">Gecikti</Badge>}
        {e.dueAt && (
          <span className="text-muted-foreground">
            Son tarih: {formatDate(e.dueAt)}
          </span>
        )}
      </span>
    </li>
  );
}

export default async function DashboardPage() {
  const sessionContext = await getServerSessionContext();
  if (!sessionContext) redirect("/login");
  const feed = await homeFeed(await loadAuthorizedUser(sessionContext.user.id));

  return (
    <div className="space-y-8">
      <PageHeader
        title={`Hoş geldiniz, ${sessionContext.user.firstName}`}
        breadcrumbs={[{ label: "Ana sayfa" }]}
      />

      <section aria-labelledby="assigned" className="space-y-2">
        <h2 id="assigned" className="text-lg font-semibold">
          Bana atanan eğitimler
        </h2>
        {feed.assigned.length === 0 ? (
          <p className="text-muted-foreground text-sm">
            Size atanmış bir eğitim yok.
          </p>
        ) : (
          <ul className="divide-y rounded-lg border px-4">
            {feed.assigned.map((e) => (
              <CourseRow key={e.id} e={e} />
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="in-progress" className="space-y-2">
        <h2 id="in-progress" className="text-lg font-semibold">
          Devam eden kurslar
        </h2>
        {feed.inProgress.length === 0 ? (
          <p className="text-muted-foreground text-sm">
            Henüz kendi seçtiğiniz bir kurs yok.{" "}
            <Link href="/catalog" className="underline">
              Kataloğa göz atın.
            </Link>
          </p>
        ) : (
          <ul className="divide-y rounded-lg border px-4">
            {feed.inProgress.map((e) => (
              <CourseRow key={e.id} e={e} />
            ))}
          </ul>
        )}
      </section>

      {feed.completed.length > 0 && (
        <section aria-labelledby="completed" className="space-y-2">
          <h2 id="completed" className="text-lg font-semibold">
            Tamamlananlar
          </h2>
          <ul className="divide-y rounded-lg border px-4">
            {feed.completed.map((e) => (
              <CourseRow key={e.id} e={e} />
            ))}
          </ul>
        </section>
      )}

      <section aria-labelledby="new-courses" className="space-y-2">
        <h2 id="new-courses" className="text-lg font-semibold">
          Yeni kurslar
        </h2>
        {feed.newCourses.length === 0 ? (
          <p className="text-muted-foreground text-sm">Yeni kurs yok.</p>
        ) : (
          <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {feed.newCourses.map((c) => (
              <li key={c.id} className="rounded-lg border p-3">
                <Link
                  href={`/catalog/${c.id}`}
                  className="font-medium hover:underline"
                >
                  {c.title}
                </Link>
                <p className="text-muted-foreground text-xs">
                  {LEVEL_LABEL[c.level]}
                  {c.categoryName ? ` · ${c.categoryName}` : ""}
                </p>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
