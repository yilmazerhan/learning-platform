"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Eye } from "lucide-react";
import { useTranslations } from "next-intl";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ErrorState } from "@/components/app/error-state";
import { PageHeader } from "@/components/app/page-header";
import { useToast } from "@/hooks/use-toast";
import {
  ApiError,
  CSRF_COOKIE_NAME,
  deleteJson,
  getJson,
  patchJson,
  postJson,
  putJson,
} from "@/lib/api-client";
import { ConfirmationDialog } from "@/components/app/confirmation-dialog";
import type {
  CourseDeletionImpactDto,
  CourseDetailDto,
} from "@/modules/catalog";
import { DetailsPanel } from "./details-panel";
import { OutlineEditor, type OutlineHandlers } from "./outline-editor";
import { WorkflowPanel } from "./workflow-panel";

/** The course builder (the instructor's main screen): outline on the left, details on the right. */
export function CourseBuilder({
  courseId,
  currentUserId,
  canTuneAttempts,
}: {
  courseId: string;
  currentUserId: string;
  /** Only an admin changes a quiz's number of attempts. */
  canTuneAttempts: boolean;
}) {
  const t = useTranslations("editor");
  const tw = useTranslations("editorWorkflow");
  const tc = useTranslations("common");
  const router = useRouter();
  const { toast } = useToast();
  const [course, setCourse] = useState<CourseDetailDto | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [purgeImpact, setPurgeImpact] =
    useState<CourseDeletionImpactDto | null>(null);

  // Only the newest request may write the screen: an older response that
  // arrives late would otherwise bring back a layout the user already left.
  const latest = useRef(0);
  // Changes are sent one after another, in the order the user made them. Two in
  // flight at once can reach the server in either order, and the older one would win.
  const chain = useRef<Promise<unknown>>(Promise.resolve());

  const load = useCallback(async () => {
    setError(null);
    const mine = ++latest.current;
    try {
      const fresh = await getJson<CourseDetailDto>(
        `/api/v1/courses/${courseId}`,
      );
      if (mine === latest.current) setCourse(fresh);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t("loadError"));
    }
  }, [courseId, t]);

  useEffect(() => {
    load();
  }, [load]);

  /** Runs a mutation that returns the fresh course; on failure shows why and re-syncs from the server. */
  async function run(action: () => Promise<CourseDetailDto>, failure: string) {
    const mine = ++latest.current;
    const result = chain.current.then(action);
    chain.current = result.catch(() => undefined);
    try {
      const next = await result;
      if (mine === latest.current) setCourse(next);
    } catch (err) {
      toast({
        title: err instanceof ApiError ? err.message : failure,
        variant: "destructive",
      });
      await load();
    }
  }

  const opts = { csrfCookieName: CSRF_COOKIE_NAME };
  const base = `/api/v1/courses/${courseId}`;
  const handlers: OutlineHandlers = {
    addSection: (title) =>
      run(
        () => postJson<CourseDetailDto>(`${base}/sections`, { title }, opts),
        t("failAddSection"),
      ),
    renameSection: (id, title) =>
      run(
        () =>
          patchJson<CourseDetailDto>(`${base}/sections/${id}`, { title }, opts),
        t("failRenameSection"),
      ),
    deleteSection: (id) =>
      run(
        () => deleteJson<CourseDetailDto>(`${base}/sections/${id}`, opts),
        t("failDeleteSection"),
      ),
    addLesson: (sectionId, title) =>
      run(
        () =>
          postJson<CourseDetailDto>(
            `${base}/sections/${sectionId}/lessons`,
            { title },
            opts,
          ),
        t("failAddLesson"),
      ),
    renameLesson: (id, title) =>
      run(
        () =>
          patchJson<CourseDetailDto>(`${base}/lessons/${id}`, { title }, opts),
        t("failRenameLesson"),
      ),
    deleteLesson: (id) =>
      run(
        () => deleteJson<CourseDetailDto>(`${base}/lessons/${id}`, opts),
        t("failDeleteLesson"),
      ),
    removeVideo: (lessonId) =>
      run(
        () =>
          deleteJson<CourseDetailDto>(
            `${base}/lessons/${lessonId}/video`,
            opts,
          ),
        t("failRemoveVideo"),
      ),
    refresh: load,
    reorder: async (sections) => {
      // Optimistic: show the new order immediately, then confirm with the server.
      setCourse((prev) => {
        if (!prev) return prev;
        const lessons = new Map(
          prev.sections.flatMap((s) =>
            s.lessons.map((l) => [l.id, l] as const),
          ),
        );
        const byId = new Map(prev.sections.map((s) => [s.id, s] as const));
        return {
          ...prev,
          sections: sections.flatMap((s, position) => {
            const section = byId.get(s.id);
            if (!section) return [];
            return [
              {
                ...section,
                position,
                lessons: s.lessonIds.flatMap((id, i) => {
                  const lesson = lessons.get(id);
                  return lesson ? [{ ...lesson, position: i }] : [];
                }),
              },
            ];
          }),
        };
      });
      await run(
        () => putJson<CourseDetailDto>(`${base}/outline`, { sections }, opts),
        t("failReorder"),
      );
    },
  };

  /** Archives, or (permanent) removes the course for good with everything that belongs to it. */
  async function deleteCourse(permanent = false) {
    try {
      const result = await deleteJson<{
        result: "DELETED" | "ARCHIVED" | "PURGED";
      }>(permanent ? `${base}?permanent=true` : base, opts);
      toast({
        title:
          result.result === "ARCHIVED"
            ? t("courseArchived")
            : t("courseDeleted"),
      });
      router.push("/courses");
    } catch (err) {
      toast({
        title: err instanceof ApiError ? err.message : t("actionFailed"),
        variant: "destructive",
      });
    }
  }

  /** The confirmation says what will be lost, so the numbers come from the server first. */
  async function askPurge() {
    try {
      setPurgeImpact(
        await getJson<CourseDeletionImpactDto>(`${base}/deletion-impact`),
      );
    } catch (err) {
      toast({
        title: err instanceof ApiError ? err.message : t("actionFailed"),
        variant: "destructive",
      });
    }
  }

  if (error) return <ErrorState message={error} onRetry={load} />;
  if (!course)
    return <p className="text-muted-foreground text-sm">{tc("loading")}</p>;

  return (
    <div>
      <PageHeader
        title={course.version.title}
        breadcrumbs={[
          { label: t("breadcrumbCourses"), href: "/courses" },
          { label: t("breadcrumbEdit") },
        ]}
        actions={
          <>
            <Badge
              variant={
                course.version.status === "PUBLISHED" ? "success" : "outline"
              }
            >
              {tw(
                `status.${course.status === "ARCHIVED" ? "ARCHIVED" : course.version.status}`,
              )}
            </Badge>
            <Button variant="outline" asChild>
              <Link href={`/courses/${course.id}/preview`}>
                <Eye aria-hidden /> {t("previewAsParticipant")}
              </Link>
            </Button>
            {!course.deletable && (
              <Button variant="outline" onClick={() => setConfirmDelete(true)}>
                {t("archiveCourse")}
              </Button>
            )}
            <Button variant="destructive" onClick={askPurge}>
              {course.deletable ? t("deleteCourse") : t("purgeCourse")}
            </Button>
          </>
        }
      />

      {!course.editable && (
        <p
          role="status"
          className="bg-muted mb-4 rounded-md border px-3 py-2 text-sm"
        >
          {t("locked", { status: t(`statusInline.${course.version.status}`) })}
        </p>
      )}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <div className="space-y-3">
          <h2 className="text-lg font-semibold">{t("curriculum")}</h2>
          <OutlineEditor
            sections={course.sections}
            disabled={!course.editable}
            handlers={handlers}
            courseId={course.id}
            canTuneAttempts={canTuneAttempts}
          />
        </div>
        <div className="space-y-6">
          <WorkflowPanel
            courseId={course.id}
            refreshKey={`${course.version.id}:${course.version.status}:${JSON.stringify(course.sections.map((s) => [s.title, s.quiz?.questionCount ?? 0, s.lessons.map((l) => [l.title, l.video?.status])]))}`}
            onChanged={load}
          />
          <DetailsPanel
            key={course.version.id}
            course={course}
            currentUserId={currentUserId}
            onChange={setCourse}
          />
        </div>
      </div>

      <ConfirmationDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={t("archiveTitle")}
        description={t("archiveDescription")}
        confirmLabel={t("archiveConfirm")}
        cancelLabel={tc("cancel")}
        variant="destructive"
        onConfirm={() => deleteCourse(false)}
      />
      <ConfirmationDialog
        open={purgeImpact !== null}
        onOpenChange={(open) => {
          if (!open) setPurgeImpact(null);
        }}
        title={t("purgeTitle")}
        description={
          purgeImpact
            ? t("purgeDescription", {
                title: purgeImpact.title,
                versions: purgeImpact.versions,
                enrollments: purgeImpact.enrollments,
                certificates: purgeImpact.certificates,
                videos: purgeImpact.videos,
              })
            : ""
        }
        confirmLabel={t("purgeConfirm")}
        cancelLabel={tc("cancel")}
        variant="destructive"
        onConfirm={() => deleteCourse(true)}
      />
    </div>
  );
}
