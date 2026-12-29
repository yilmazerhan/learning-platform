import Link from "next/link";
import { redirect } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { getTranslations } from "next-intl/server";
import { getServerSessionContext } from "@/server/http/request-context";
import { loadAuthorizedUser } from "@/modules/authorization";
import { homeFeed, type EnrollmentDto } from "@/modules/enrollment";
import { Badge } from "@/components/ui/badge";
import { formatDate, levelLabel } from "@/lib/format";

function CourseRow({ e }: { e: EnrollmentDto }) {
  const t = useTranslations("dashboard");
  const locale = useLocale();
  return (
    <li className="flex flex-wrap items-center justify-between gap-2 py-2">
      <Link
        href={`/learn/${e.courseId}`}
        className="font-medium hover:underline"
      >
        {e.courseTitle}
      </Link>
      <span className="flex items-center gap-2 text-sm">
        <span className="text-muted-foreground">
          {t("progress", { percent: e.progressPercent })}
        </span>
        {e.overdue && <Badge variant="destructive">{t("overdue")}</Badge>}
        {e.dueAt && (
          <span className="text-muted-foreground">
            {t("dueDate", { date: formatDate(e.dueAt, locale) })}
          </span>
        )}
      </span>
    </li>
  );
}

export default async function DashboardPage() {
  const sessionContext = await getServerSessionContext();
  if (!sessionContext) redirect("/login");
  const t = await getTranslations("dashboard");
  const tf = await getTranslations("format");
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
            {t("welcome", { name: sessionContext.user.firstName })}
          </h1>
          <ul
            aria-label={t("summary")}
            className="flex flex-wrap gap-3 text-sm"
          >
            <li className="rounded-md bg-white/10 px-3 py-1.5">
              <strong className="mr-1 font-mono text-lg text-[#E7E84E]">
                {feed.assigned.length}
              </strong>
              {t("assignedCount")}
            </li>
            <li className="rounded-md bg-white/10 px-3 py-1.5">
              <strong className="mr-1 font-mono text-lg text-[#E7E84E]">
                {feed.inProgress.length}
              </strong>
              {t("inProgressCount")}
            </li>
            <li className="rounded-md bg-white/10 px-3 py-1.5">
              <strong className="mr-1 font-mono text-lg text-[#E7E84E]">
                {feed.completed.length}
              </strong>
              {t("completedCount")}
            </li>
          </ul>
        </div>
      </header>

      <section aria-labelledby="assigned" className="space-y-2">
        <h2 id="assigned" className="text-lg font-semibold">
          {t("assignedHeading")}
        </h2>
        {feed.assigned.length === 0 ? (
          <p className="text-muted-foreground text-sm">{t("noAssigned")}</p>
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
          {t("inProgressHeading")}
        </h2>
        {feed.inProgress.length === 0 ? (
          <p className="text-muted-foreground text-sm">
            {t("noInProgress")}{" "}
            <Link href="/catalog" className="underline">
              {t("browseCatalog")}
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
            {t("completedHeading")}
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
          {t("newHeading")}
        </h2>
        {feed.newCourses.length === 0 ? (
          <p className="text-muted-foreground text-sm">{t("noNew")}</p>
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
                  {levelLabel(c.level, tf)}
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
