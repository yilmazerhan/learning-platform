"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Library, Search } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { EmptyState } from "@/components/app/empty-state";
import { ErrorState } from "@/components/app/error-state";
import { ApiError, getJson } from "@/lib/api-client";
import { LEVEL_LABEL, formatDuration } from "@/lib/format";
import type { CatalogCourseDto } from "@/modules/catalog";

const selectClass =
  "border-input bg-background h-9 rounded-md border px-3 text-sm";

/** Browse and search the courses this person may see. */
export function CatalogView() {
  const [q, setQ] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [level, setLevel] = useState("");
  const [categories, setCategories] = useState<{ id: string; name: string }[]>(
    [],
  );
  const [courses, setCourses] = useState<CatalogCourseDto[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    getJson<{ id: string; name: string }[]>("/api/v1/categories")
      .then(setCategories)
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    const params = new URLSearchParams();
    if (q.trim()) params.set("q", q.trim());
    if (categoryId) params.set("categoryId", categoryId);
    if (level) params.set("level", level);
    let current = true;
    const timer = setTimeout(() => {
      getJson<CatalogCourseDto[]>(`/api/v1/catalog?${params}`)
        .then((list) => {
          if (!current) return;
          setError(null);
          setCourses(list);
        })
        .catch((err) => {
          if (current)
            setError(
              err instanceof ApiError ? err.message : "Katalog yüklenemedi.",
            );
        });
    }, 250);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [q, categoryId, level]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-60 flex-1 space-y-1">
          <Label htmlFor="catalog-search">Kurs ara</Label>
          <div className="relative">
            <Search
              className="text-muted-foreground absolute top-2.5 left-3 size-4"
              aria-hidden
            />
            <Input
              id="catalog-search"
              type="search"
              className="pl-9"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Örn. iş güvenliği"
            />
          </div>
        </div>
        <div className="space-y-1">
          <Label htmlFor="catalog-category">Kategori</Label>
          <select
            id="catalog-category"
            className={selectClass}
            value={categoryId}
            onChange={(e) => setCategoryId(e.target.value)}
          >
            <option value="">Tümü</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1">
          <Label htmlFor="catalog-level">Seviye</Label>
          <select
            id="catalog-level"
            className={selectClass}
            value={level}
            onChange={(e) => setLevel(e.target.value)}
          >
            <option value="">Tümü</option>
            {Object.entries(LEVEL_LABEL).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </div>
      </div>

      {error && <ErrorState message={error} onRetry={() => setQ((x) => x)} />}
      {!error && courses === null && (
        <p className="text-muted-foreground text-sm">Yükleniyor…</p>
      )}
      {!error && courses?.length === 0 && (
        <EmptyState
          icon={Library}
          title={
            q || categoryId || level
              ? "Aramanıza uyan kurs yok."
              : "Henüz yayında kurs yok."
          }
        />
      )}
      {courses && courses.length > 0 && (
        <ul
          className="stagger grid gap-4 sm:grid-cols-2 xl:grid-cols-3"
          aria-label="Kurslar"
        >
          {courses.map((c) => (
            <li
              key={c.id}
              className="lift bg-card flex flex-col gap-2 rounded-lg border p-4"
            >
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="outline">{LEVEL_LABEL[c.level]}</Badge>
                {c.categoryName && (
                  <Badge variant="secondary">{c.categoryName}</Badge>
                )}
                {c.enrollment && (
                  <Badge
                    variant={
                      c.enrollment.status === "COMPLETED" ? "success" : "info"
                    }
                  >
                    {c.enrollment.status === "COMPLETED"
                      ? "Tamamlandı"
                      : "Kayıtlısınız"}
                  </Badge>
                )}
              </div>
              <h2 className="text-lg font-semibold">
                <Link href={`/catalog/${c.id}`} className="hover:underline">
                  {c.title}
                </Link>
              </h2>
              {c.summary && (
                <p className="text-muted-foreground text-sm">{c.summary}</p>
              )}
              <p className="text-muted-foreground mt-auto text-xs">
                {c.lessonCount} ders · {formatDuration(c.durationSec)} ·{" "}
                {c.instructors.join(", ")}
              </p>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
