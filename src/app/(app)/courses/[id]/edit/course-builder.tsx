"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Eye } from "lucide-react";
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
import type { CourseDetailDto } from "@/modules/catalog";
import { VERSION_STATUS_LABEL } from "../../courses-view";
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
  const router = useRouter();
  const { toast } = useToast();
  const [course, setCourse] = useState<CourseDetailDto | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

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
      setError(err instanceof ApiError ? err.message : "Bir sorun oluştu.");
    }
  }, [courseId]);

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
        "Bölüm eklenemedi.",
      ),
    renameSection: (id, title) =>
      run(
        () =>
          patchJson<CourseDetailDto>(`${base}/sections/${id}`, { title }, opts),
        "Bölüm adı kaydedilemedi.",
      ),
    deleteSection: (id) =>
      run(
        () => deleteJson<CourseDetailDto>(`${base}/sections/${id}`, opts),
        "Bölüm silinemedi.",
      ),
    addLesson: (sectionId, title) =>
      run(
        () =>
          postJson<CourseDetailDto>(
            `${base}/sections/${sectionId}/lessons`,
            { title },
            opts,
          ),
        "Ders eklenemedi.",
      ),
    renameLesson: (id, title) =>
      run(
        () =>
          patchJson<CourseDetailDto>(`${base}/lessons/${id}`, { title }, opts),
        "Ders adı kaydedilemedi.",
      ),
    deleteLesson: (id) =>
      run(
        () => deleteJson<CourseDetailDto>(`${base}/lessons/${id}`, opts),
        "Ders silinemedi.",
      ),
    removeVideo: (lessonId) =>
      run(
        () =>
          deleteJson<CourseDetailDto>(
            `${base}/lessons/${lessonId}/video`,
            opts,
          ),
        "Video kaldırılamadı.",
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
        "Sıra kaydedilemedi.",
      );
    },
  };

  async function deleteCourse() {
    try {
      const result = await deleteJson<{ result: "DELETED" | "ARCHIVED" }>(
        base,
        opts,
      );
      toast({
        title:
          result.result === "DELETED" ? "Kurs silindi." : "Kurs arşivlendi.",
      });
      router.push("/courses");
    } catch (err) {
      toast({
        title: err instanceof ApiError ? err.message : "İşlem yapılamadı.",
        variant: "destructive",
      });
    }
  }

  if (error) return <ErrorState message={error} onRetry={load} />;
  if (!course)
    return <p className="text-muted-foreground text-sm">Yükleniyor…</p>;

  return (
    <div>
      <PageHeader
        title={course.version.title}
        breadcrumbs={[
          { label: "Kurslarım", href: "/courses" },
          { label: "Kurs düzenle" },
        ]}
        actions={
          <>
            <Badge
              variant={
                course.version.status === "PUBLISHED" ? "success" : "outline"
              }
            >
              {course.status === "ARCHIVED"
                ? "Arşivlendi"
                : (VERSION_STATUS_LABEL[course.version.status] ??
                  course.version.status)}
            </Badge>
            <Button variant="outline" asChild>
              <Link href={`/courses/${course.id}/preview`}>
                <Eye aria-hidden /> Katılımcı gözüyle önizle
              </Link>
            </Button>
            <Button variant="outline" onClick={() => setConfirmDelete(true)}>
              {course.deletable ? "Kursu sil" : "Kursu arşivle"}
            </Button>
          </>
        }
      />

      {!course.editable && (
        <p
          role="status"
          className="bg-muted mb-4 rounded-md border px-3 py-2 text-sm"
        >
          Bu sürüm {VERSION_STATUS_LABEL[course.version.status]?.toLowerCase()}{" "}
          durumunda olduğu için değiştirilemez.
        </p>
      )}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <div className="space-y-3">
          <h2 className="text-lg font-semibold">Müfredat</h2>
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
        title={course.deletable ? "Kurs silinsin mi?" : "Kurs arşivlensin mi?"}
        description={
          course.deletable
            ? "Bu kurs hiç yayımlanmadı; silinirse geri alınamaz."
            : "Kurs yayımlanmış olduğu için silinemez; arşivlenir, kayıtlar ve sertifikalar korunur."
        }
        confirmLabel={course.deletable ? "Sil" : "Arşivle"}
        cancelLabel="Vazgeç"
        variant="destructive"
        onConfirm={deleteCourse}
      />
    </div>
  );
}
