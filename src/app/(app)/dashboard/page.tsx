import Link from "next/link";
import { redirect } from "next/navigation";
import { getServerSessionContext } from "@/server/http/request-context";
import { loadAuthorizedUser } from "@/modules/authorization";
import { homeFeed, type EnrollmentDto } from "@/modules/enrollment";
import { Badge } from "@/components/ui/badge";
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
      <header className="bg-ink relative overflow-hidden rounded-lg p-6 text-white shadow-[6px_6px_0_0_var(--blue)]">
        <div
          aria-hidden
          className="absolute -top-16 -right-10 size-56 rounded-full bg-[#2A63F6]"
        />
        <div
          aria-hidden
          className="absolute -right-4 bottom-[-3rem] size-32 rounded-full bg-[#E7E84E]"
        />
        <div className="relative space-y-4">
          <h1 className="font-display text-4xl font-extrabold tracking-tight">
            Hoş geldiniz, {sessionContext.user.firstName}
          </h1>
          <ul aria-label="Özet" className="flex flex-wrap gap-3 text-sm">
            <li className="rounded-md bg-white/10 px-3 py-1.5">
              <strong className="mr-1 font-mono text-lg text-[#E7E84E]">
                {feed.assigned.length}
              </strong>
              atanan eğitim
            </li>
            <li className="rounded-md bg-white/10 px-3 py-1.5">
              <strong className="mr-1 font-mono text-lg text-[#E7E84E]">
                {feed.inProgress.length}
              </strong>
              devam eden
            </li>
            <li className="rounded-md bg-white/10 px-3 py-1.5">
              <strong className="mr-1 font-mono text-lg text-[#E7E84E]">
                {feed.completed.length}
              </strong>
              tamamlanan
            </li>
          </ul>
        </div>
      </header>

      <section aria-labelledby="assigned" className="space-y-2">
        <h2 id="assigned" className="text-lg font-semibold">
          Bana atanan eğitimler
        </h2>
        {feed.assigned.length === 0 ? (
          <p className="text-muted-foreground text-sm">
            Size atanmış bir eğitim yok.
          </p>
        ) : (
          <ul className="bg-card divide-y rounded-lg border px-4">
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
          <ul className="bg-card divide-y rounded-lg border px-4">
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
          <ul className="bg-card divide-y rounded-lg border px-4">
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
          <ul className="stagger grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {feed.newCourses.map((c) => (
              <li key={c.id} className="lift bg-card rounded-lg border p-3">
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
