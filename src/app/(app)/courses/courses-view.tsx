"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { format } from "date-fns";
import { BookOpen } from "lucide-react";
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
import { ErrorState } from "@/components/app/error-state";
import { useToast } from "@/hooks/use-toast";
import {
  ApiError,
  CSRF_COOKIE_NAME,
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
}

interface Options {
  categories: { id: string; name: string }[];
}

export const VERSION_STATUS_LABEL: Record<string, string> = {
  DRAFT: "Taslak",
  IN_REVIEW: "İncelemede",
  CHANGES_REQUESTED: "Düzeltme istendi",
  APPROVED: "Onaylandı",
  PUBLISHED: "Yayında",
  ARCHIVED: "Arşivlendi",
};

export function CoursesView({ canCreate }: { canCreate: boolean }) {
  const router = useRouter();
  const { toast } = useToast();
  const [courses, setCourses] = useState<CourseRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [categoryId, setCategoryId] = useState<string>("none");
  const [options, setOptions] = useState<Options | null>(null);
  const [creating, setCreating] = useState(false);

  async function load() {
    setError(null);
    try {
      setCourses(await getJson<CourseRow[]>("/api/v1/courses"));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Bir sorun oluştu.");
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
        title: err instanceof ApiError ? err.message : "Kurs oluşturulamadı.",
        variant: "destructive",
      });
      setCreating(false);
    }
  }

  if (error) return <ErrorState message={error} onRetry={load} />;
  if (!courses)
    return <p className="text-muted-foreground text-sm">Yükleniyor…</p>;

  return (
    <div className="space-y-4">
      {canCreate && (
        <div className="flex justify-end">
          <Button onClick={() => setOpen(true)}>Yeni kurs</Button>
        </div>
      )}

      {courses.length === 0 ? (
        <EmptyState
          icon={BookOpen}
          title="Henüz bir kursunuz yok."
          action={
            canCreate ? (
              <Button onClick={() => setOpen(true)}>İlk kursu oluştur</Button>
            ) : undefined
          }
        />
      ) : (
        <div className="overflow-x-auto rounded-md border">
          <table className="w-full text-sm">
            <thead className="bg-muted/50 text-left">
              <tr>
                <th className="px-3 py-2 font-medium">Kurs</th>
                <th className="px-3 py-2 font-medium">Durum</th>
                <th className="px-3 py-2 font-medium">Kategori</th>
                <th className="px-3 py-2 font-medium">İçerik</th>
                <th className="px-3 py-2 font-medium">Sahibi</th>
                <th className="px-3 py-2 font-medium">Güncelleme</th>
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
                        ? "Arşivlendi"
                        : (VERSION_STATUS_LABEL[c.versionStatus] ??
                          c.versionStatus)}
                    </Badge>
                  </td>
                  <td className="px-3 py-2">{c.categoryName ?? "—"}</td>
                  <td className="px-3 py-2">
                    {c.sectionCount} bölüm, {c.lessonCount} ders
                  </td>
                  <td className="px-3 py-2">{c.ownerName}</td>
                  <td className="px-3 py-2">
                    {format(new Date(c.updatedAt), "d MMM yyyy HH:mm")}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent className="w-full sm:max-w-md">
          <SheetHeader>
            <SheetTitle>Yeni kurs</SheetTitle>
            <SheetDescription>
              Önce adını verin; bölümleri ve dersleri sonra eklersiniz.
            </SheetDescription>
          </SheetHeader>
          <form
            className="space-y-4 px-4 pb-4"
            onSubmit={(e) => {
              e.preventDefault();
              void create();
            }}
          >
            <div className="space-y-1.5">
              <Label htmlFor="new-course-title">Kurs adı</Label>
              <Input
                id="new-course-title"
                value={title}
                maxLength={200}
                onChange={(e) => setTitle(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="new-course-category">Kategori</Label>
              <Select value={categoryId} onValueChange={setCategoryId}>
                <SelectTrigger id="new-course-category">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">Kategorisiz</SelectItem>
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
              Oluştur
            </Button>
          </form>
        </SheetContent>
      </Sheet>
    </div>
  );
}
