"use client";

import { useEffect, useState } from "react";
import { BarChart3, Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { EmptyState } from "@/components/app/empty-state";
import { ErrorState } from "@/components/app/error-state";
import { ApiError, getJson } from "@/lib/api-client";
import type { ReportResult, ReportType } from "@/modules/reports";

const TYPES: { id: ReportType; label: string }[] = [
  { id: "progress", label: "Kullanıcı ilerleme" },
  { id: "activity", label: "Etkinlik kayıtları" },
  { id: "course", label: "Kurs" },
  { id: "assignments", label: "Atamalar" },
  { id: "certificates", label: "Sertifikalar" },
];
const selectClass =
  "border-input bg-background h-9 rounded-md border px-3 text-sm";

function formatCell(key: string, value: string | number | null): string {
  if (value === null || value === "") return "—";
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}T/.test(value)) {
    return new Intl.DateTimeFormat("tr-TR", {
      dateStyle: "short",
      timeStyle: key === "at" || key === "endedAt" ? "short" : undefined,
    }).format(new Date(value));
  }
  return String(value);
}

export function ReportsView() {
  const [type, setType] = useState<ReportType>("progress");
  const [courses, setCourses] = useState<{ id: string; title: string }[]>([]);
  const [courseId, setCourseId] = useState("");
  const [q, setQ] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [report, setReport] = useState<ReportResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    getJson<{ id: string; title: string }[]>("/api/v1/reports/courses")
      .then(setCourses)
      .catch(() => undefined);
  }, []);

  const params = new URLSearchParams();
  if (courseId) params.set("courseId", courseId);
  if (q.trim() && type !== "course") params.set("q", q.trim());
  if (from) params.set("from", from);
  if (to) params.set("to", to);

  const query = params.toString();
  useEffect(() => {
    let current = true;
    const timer = setTimeout(() => {
      getJson<ReportResult>(`/api/v1/reports/${type}?${query}`)
        .then((r) => {
          if (!current) return;
          setError(null);
          setReport(r);
        })
        .catch(
          (err) =>
            current &&
            setError(
              err instanceof ApiError ? err.message : "Rapor alınamadı.",
            ),
        );
    }, 250);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [type, query]);

  const exportHref = (format: "csv" | "json") =>
    `/api/v1/reports/${type}?${query}${query ? "&" : ""}format=${format}`;

  return (
    <div className="space-y-4">
      <div
        role="tablist"
        aria-label="Rapor türü"
        className="flex flex-wrap gap-2"
      >
        {TYPES.map((t) => (
          <Button
            key={t.id}
            role="tab"
            aria-selected={type === t.id}
            variant={type === t.id ? "default" : "outline"}
            size="sm"
            onClick={() => {
              setReport(null);
              setType(t.id);
            }}
          >
            {t.label}
          </Button>
        ))}
      </div>

      <div className="flex flex-wrap items-end gap-3">
        <div className="space-y-1">
          <Label htmlFor="rep-course">Kurs</Label>
          <select
            id="rep-course"
            className={selectClass}
            value={courseId}
            onChange={(e) => setCourseId(e.target.value)}
          >
            <option value="">Tümü</option>
            {courses.map((c) => (
              <option key={c.id} value={c.id}>
                {c.title}
              </option>
            ))}
          </select>
        </div>
        {type !== "course" && (
          <div className="space-y-1">
            <Label htmlFor="rep-q">Kişi (ad veya e-posta)</Label>
            <Input
              id="rep-q"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              className="w-56"
            />
          </div>
        )}
        <div className="space-y-1">
          <Label htmlFor="rep-from">Başlangıç</Label>
          <Input
            id="rep-from"
            type="date"
            value={from}
            onChange={(e) => setFrom(e.target.value)}
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor="rep-to">Bitiş</Label>
          <Input
            id="rep-to"
            type="date"
            value={to}
            onChange={(e) => setTo(e.target.value)}
          />
        </div>
        <div className="ml-auto flex gap-2">
          <Button asChild variant="outline" size="sm">
            <a href={exportHref("csv")}>
              <Download aria-hidden /> CSV
            </a>
          </Button>
          <Button asChild variant="outline" size="sm">
            <a href={exportHref("json")}>
              <Download aria-hidden /> JSON
            </a>
          </Button>
        </div>
      </div>

      {error && <ErrorState message={error} onRetry={() => setQ((x) => x)} />}
      {!error && !report && (
        <p className="text-muted-foreground text-sm">Yükleniyor…</p>
      )}
      {!error && report && (
        <>
          <ul aria-label="Özet" className="flex flex-wrap gap-4">
            {report.summary.map((s) => (
              <li key={s.label} className="rounded-lg border px-4 py-2 text-sm">
                <span className="text-muted-foreground">{s.label}</span>{" "}
                <strong className="ml-1 text-lg">{s.value}</strong>
              </li>
            ))}
          </ul>

          {type === "course" && report.rows.length > 0 && (
            <section
              aria-label="Bölüm grafiği"
              className="space-y-2 rounded-lg border p-4"
            >
              <h2 className="text-sm font-semibold">
                Bölümde sınavı geçenlerin kayıtlılara oranı
              </h2>
              {report.rows.map((r) => (
                <div
                  key={`${r.course}-${r.section}`}
                  className="flex items-center gap-3 text-sm"
                >
                  <span className="w-64 truncate">
                    {String(r.course)} · {String(r.section)}
                  </span>
                  <progress
                    className="h-2 w-48"
                    max={Math.max(1, Number(r.enrolled))}
                    value={Number(r.passed)}
                    aria-label={`${r.section} geçen`}
                  />
                  <span className="text-muted-foreground">
                    {String(r.passed)} / {String(r.enrolled)}
                  </span>
                </div>
              ))}
            </section>
          )}

          {report.rows.length === 0 ? (
            <EmptyState icon={BarChart3} title="Bu filtreyle kayıt yok." />
          ) : (
            <div className="overflow-x-auto rounded-lg border">
              <table className="w-full text-sm">
                <caption className="sr-only">{report.title}</caption>
                <thead className="bg-muted/50 text-left">
                  <tr>
                    {report.columns.map((c) => (
                      <th
                        key={c.key}
                        scope="col"
                        className="px-3 py-2 font-medium whitespace-nowrap"
                      >
                        {c.header}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {report.rows.slice(0, 200).map((row, i) => (
                    <tr key={i}>
                      {report.columns.map((c) => (
                        <td key={c.key} className="px-3 py-2 whitespace-nowrap">
                          {formatCell(c.key, row[c.key])}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
              {report.rows.length > 200 && (
                <p className="text-muted-foreground border-t px-3 py-2 text-xs">
                  İlk 200 satır gösteriliyor; tamamı için CSV veya JSON indirin.
                </p>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}
