"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { format } from "date-fns";
import { BookOpen, Pencil, Trash2 } from "lucide-react";
import { dateFnsLocale } from "@/i18n/date-fns";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { EmptyState } from "@/components/app/empty-state";
import { ConfirmationDialog } from "@/components/app/confirmation-dialog";
import { ErrorState } from "@/components/app/error-state";
import type { CourseDeletionImpactDto } from "@/modules/catalog";
import { useToast } from "@/hooks/use-toast";
import {
  ApiError,
  CSRF_COOKIE_NAME,
  deleteJson,
  getJson,
  postJson,
} from "@/lib/api-client";

interface CourseRow {
  id: string;
  title: string;
  status: "ACTIVE" | "ARCHIVED";
  versionStatus: string;
  categoryName: string | null;
  ownerName: string;
  sectionCount: number;
  lessonCount: number;
  updatedAt: string;
  canEdit: boolean;
  canDelete: boolean;
}

interface Options {
  categories: { id: string; name: string }[];
}

/** Turkish labels kept for the course editor; this screen uses `courses.versionStatus.*`. */
export const VERSION_STATUS_LABEL: Record<string, string> = {
  DRAFT: "Taslak",
  IN_REVIEW: "İncelemede",
  CHANGES_REQUESTED: "Düzeltme istendi",
  APPROVED: "Onaylandı",
  PUBLISHED: "Yayında",
  ARCHIVED: "Arşivlendi",
};

export function CoursesView({ canCreate }: { canCreate: boolean }) {
  const t = useTranslations("courses");
  const tc = useTranslations("common");
  const locale = useLocale();
  const router = useRouter();
  const { toast } = useToast();
  const [courses, setCourses] = useState<CourseRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [categoryId, setCategoryId] = useState<string>("none");
  const [options, setOptions] = useState<Options | null>(null);
  const [creating, setCreating] = useState(false);
  const [purge, setPurge] = useState<{
    id: string;
    impact: CourseDeletionImpactDto;
  } | null>(null);

  async function load() {
    setError(null);
    try {
      setCourses(await getJson<CourseRow[]>("/api/v1/courses"));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t("genericError"));
    }
  }
  useEffect(() => {
    load();
  }, []);

  useEffect(() => {
    if (open && canCreate && !options) {
      getJson<Options>("/api/v1/course-options")
        .then(setOptions)
        .catch(() => setOptions({ categories: [] }));
    }
  }, [open, canCreate, options]);

  async function create() {
    setCreating(true);
    try {
      const course = await postJson<{ id: string }>(
        "/api/v1/courses",
        { title, categoryId: categoryId === "none" ? null : categoryId },
        { csrfCookieName: CSRF_COOKIE_NAME },
      );
      router.push(`/courses/${course.id}/edit`);
    } catch (err) {
      toast({
        title: err instanceof ApiError ? err.message : t("createError"),
        variant: "destructive",
      });
      setCreating(false);
    }
  }

  /** The confirmation says what will be lost, so the numbers come from the server first. */
  async function askDelete(id: string) {
    try {
      const impact = await getJson<CourseDeletionImpactDto>(
        `/api/v1/courses/${id}/deletion-impact`,
      );
      setPurge({ id, impact });
    } catch (err) {
      toast({
        title: err instanceof ApiError ? err.message : t("genericError"),
        variant: "destructive",
      });
    }
  }

  async function confirmDelete() {
    if (!purge) return;
    try {
      await deleteJson(`/api/v1/courses/${purge.id}?permanent=true`, {
        csrfCookieName: CSRF_COOKIE_NAME,
      });
      toast({ title: t("deleted") });
      setPurge(null);
      await load();
    } catch (err) {
      toast({
        title: err instanceof ApiError ? err.message : t("genericError"),
        variant: "destructive",
      });
    }
  }

  if (error) return <ErrorState message={error} onRetry={load} />;
  if (!courses)
    return <p className="text-muted-foreground text-sm">{t("loading")}</p>;

  return (
    <div className="space-y-4">
      {canCreate && (
        <div className="flex justify-end">
          <Button onClick={() => setOpen(true)}>{t("newCourse")}</Button>
        </div>
      )}

      {courses.length === 0 ? (
        <EmptyState
          icon={BookOpen}
          title={t("empty")}
          action={
            canCreate ? (
              <Button onClick={() => setOpen(true)}>{t("createFirst")}</Button>
            ) : undefined
          }
        />
      ) : (
        <div tabIndex={0} className="overflow-x-auto rounded-md border">
          <table className="w-full text-sm">
            <thead className="bg-muted/50 text-left">
              <tr>
                <th className="px-3 py-2 font-medium">{t("course")}</th>
                <th className="px-3 py-2 font-medium">{t("status")}</th>
                <th className="px-3 py-2 font-medium">{t("category")}</th>
                <th className="px-3 py-2 font-medium">{t("content")}</th>
                <th className="px-3 py-2 font-medium">{t("owner")}</th>
                <th className="px-3 py-2 font-medium">{t("updated")}</th>
                <th className="px-3 py-2 text-right font-medium">
                  {t("actions")}
                </th>
              </tr>
            </thead>
            <tbody>
              {courses.map((c) => (
                <tr key={c.id} className="border-t">
                  <td className="px-3 py-2">
                    <Link
                      href={`/courses/${c.id}/edit`}
                      className="font-medium hover:underline"
                    >
                      {c.title}
                    </Link>
                  </td>
                  <td className="px-3 py-2">
                    <Badge
                      variant={
                        c.status === "ARCHIVED"
                          ? "secondary"
                          : c.versionStatus === "PUBLISHED"
                            ? "success"
                            : "outline"
                      }
                    >
                      {c.status === "ARCHIVED"
                        ? t("versionStatus.ARCHIVED")
                        : c.versionStatus in VERSION_STATUS_LABEL
                          ? t(`versionStatus.${c.versionStatus}`)
                          : c.versionStatus}
                    </Badge>
                  </td>
                  <td className="px-3 py-2">{c.categoryName ?? "—"}</td>
                  <td className="px-3 py-2">
                    {t("contentSummary", {
                      sections: c.sectionCount,
                      lessons: c.lessonCount,
                    })}
                  </td>
                  <td className="px-3 py-2">{c.ownerName}</td>
                  <td className="px-3 py-2">
                    {format(new Date(c.updatedAt), "d MMM yyyy HH:mm", {
                      locale: dateFnsLocale(locale),
                    })}
                  </td>
                  <td className="px-3 py-2">
                    <div className="flex justify-end gap-2">
                      <Button variant="outline" size="sm" asChild>
                        <Link
                          href={`/courses/${c.id}/edit`}
                          aria-label={t(c.canEdit ? "editAria" : "openAria", {
                            title: c.title,
                          })}
                        >
                          <Pencil aria-hidden />{" "}
                          {t(c.canEdit ? "edit" : "open")}
                        </Link>
                      </Button>
                      {c.canDelete && (
                        <Button
                          variant="outline"
                          size="sm"
                          className="text-destructive"
                          aria-label={t("deleteAria", { title: c.title })}
                          onClick={() => void askDelete(c.id)}
                        >
                          <Trash2 aria-hidden /> {t("delete")}
                        </Button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <ConfirmationDialog
        open={purge !== null}
        onOpenChange={(next) => {
          if (!next) setPurge(null);
        }}
        title={t("deleteTitle")}
        description={
          purge
            ? t("deleteDescription", {
                title: purge.impact.title,
                versions: purge.impact.versions,
                enrollments: purge.impact.enrollments,
                certificates: purge.impact.certificates,
                videos: purge.impact.videos,
              })
            : ""
        }
        confirmLabel={t("delete")}
        cancelLabel={tc("cancel")}
        variant="destructive"
        onConfirm={() => void confirmDelete()}
      />

      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent className="w-full sm:max-w-md">
          <SheetHeader>
            <SheetTitle>{t("newCourse")}</SheetTitle>
            <SheetDescription>{t("sheetDescription")}</SheetDescription>
          </SheetHeader>
          <form
            className="space-y-4 px-4 pb-4"
            onSubmit={(e) => {
              e.preventDefault();
              void create();
            }}
          >
            <div className="space-y-1.5">
              <Label htmlFor="new-course-title">{t("courseName")}</Label>
              <Input
                id="new-course-title"
                value={title}
                maxLength={200}
                onChange={(e) => setTitle(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="new-course-category">{t("category")}</Label>
              <Select value={categoryId} onValueChange={setCategoryId}>
                <SelectTrigger id="new-course-category">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">{t("noCategory")}</SelectItem>
                  {options?.categories.map((c) => (
                    <SelectItem key={c.id} value={c.id}>
                      {c.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <Button
              type="submit"
              className="w-full"
              disabled={creating || !title.trim()}
            >
              {t("create")}
            </Button>
          </form>
        </SheetContent>
      </Sheet>
    </div>
  );
}
