"use client";

import { useCallback, useEffect, useState } from "react";
import { ClipboardList, Plus } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ConfirmationDialog } from "@/components/app/confirmation-dialog";
import { EmptyState } from "@/components/app/empty-state";
import { ErrorState } from "@/components/app/error-state";
import { useToast } from "@/hooks/use-toast";
import {
  ApiError,
  CSRF_COOKIE_NAME,
  deleteJson,
  getJson,
  postJson,
} from "@/lib/api-client";
import { formatDate } from "@/lib/format";
import type {
  AssigneeSearchDto,
  AssignmentRowDto,
  AssignResultDto,
} from "@/modules/enrollment";

const opts = { csrfCookieName: CSRF_COOKIE_NAME };
const selectClass =
  "border-input bg-background h-9 rounded-md border px-3 text-sm";

const STATUS_LABEL = {
  ACTIVE: "Sürüyor",
  COMPLETED: "Tamamlandı",
  CANCELLED: "İptal edildi",
} as const;
const SKIP_LABEL = {
  INACTIVE: "hesabı pasif",
  ALREADY_ENROLLED: "zaten kayıtlı",
} as const;

type Picked =
  | { kind: "user"; id: string; label: string }
  | { kind: "group"; id: string; label: string };

function AssignDialog({
  open,
  onOpenChange,
  onDone,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDone: () => void;
}) {
  const { toast } = useToast();
  const [courses, setCourses] = useState<{ id: string; title: string }[]>([]);
  const [courseId, setCourseId] = useState("");
  const [q, setQ] = useState("");
  const [found, setFound] = useState<AssigneeSearchDto>({
    users: [],
    groups: [],
  });
  const [picked, setPicked] = useState<Picked[]>([]);
  const [due, setDue] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<AssignResultDto | null>(null);

  useEffect(() => {
    if (!open) return;
    setResult(null);
    getJson<{ id: string; title: string }[]>("/api/v1/assignments/courses")
      .then(setCourses)
      .catch(() => undefined);
  }, [open]);

  useEffect(() => {
    if (q.trim().length < 2) {
      setFound({ users: [], groups: [] });
      return;
    }
    let current = true;
    const t = setTimeout(() => {
      getJson<AssigneeSearchDto>(
        `/api/v1/assignments/assignees?q=${encodeURIComponent(q.trim())}`,
      )
        .then((r) => current && setFound(r))
        .catch(() => undefined);
    }, 250);
    return () => {
      current = false;
      clearTimeout(t);
    };
  }, [q]);

  function add(p: Picked) {
    setPicked((list) =>
      list.some((x) => x.kind === p.kind && x.id === p.id)
        ? list
        : [...list, p],
    );
  }

  async function submit() {
    setBusy(true);
    try {
      const dueAt = due ? new Date(`${due}T23:59:00`).toISOString() : null;
      const r = await postJson<AssignResultDto>(
        "/api/v1/assignments",
        {
          courseId,
          userIds: picked.filter((p) => p.kind === "user").map((p) => p.id),
          groupIds: picked.filter((p) => p.kind === "group").map((p) => p.id),
          dueAt,
        },
        opts,
      );
      setResult(r);
      onDone();
    } catch (err) {
      const detail =
        err instanceof ApiError && err.details?.length
          ? ` ${err.details[0].message}`
          : "";
      toast({
        title:
          (err instanceof ApiError ? err.message : "Atama yapılamadı.") +
          detail,
        variant: "destructive",
      });
    } finally {
      setBusy(false);
    }
  }

  function close(next: boolean) {
    if (!next) {
      setPicked([]);
      setQ("");
      setDue("");
      setCourseId("");
      setResult(null);
    }
    onOpenChange(next);
  }

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Yeni atama</DialogTitle>
          <DialogDescription>
            Bir kurs seçin; kişileri veya grupları ekleyin. Grup seçmek, grubun
            şu anki üyelerini seçer.
          </DialogDescription>
        </DialogHeader>

        {result ? (
          <div role="status" className="space-y-2 text-sm">
            <p>
              <strong>{result.assigned.length}</strong> kişiye atandı.
            </p>
            {result.skipped.length > 0 && (
              <div>
                <p>Atanamayanlar:</p>
                <ul className="list-disc pl-5">
                  {result.skipped.map((s) => (
                    <li key={s.userId}>
                      {s.userName} — {SKIP_LABEL[s.reason]}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <DialogFooter>
              <Button onClick={() => close(false)}>Kapat</Button>
            </DialogFooter>
          </div>
        ) : (
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              void submit();
            }}
          >
            <div className="space-y-1">
              <Label htmlFor="assign-course">Kurs</Label>
              <select
                id="assign-course"
                className={`${selectClass} w-full`}
                value={courseId}
                onChange={(e) => setCourseId(e.target.value)}
              >
                <option value="">Seçin…</option>
                {courses.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.title}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1">
              <Label htmlFor="assign-search">Kişi veya grup ara</Label>
              <Input
                id="assign-search"
                value={q}
                onChange={(e) => setQ(e.target.value)}
                autoComplete="off"
              />
              {(found.users.length > 0 || found.groups.length > 0) && (
                <ul
                  aria-label="Arama sonuçları"
                  className="max-h-40 divide-y overflow-y-auto rounded-md border text-sm"
                >
                  {found.groups.map((g) => (
                    <li key={g.id}>
                      <button
                        type="button"
                        className="hover:bg-muted w-full px-3 py-1.5 text-left"
                        onClick={() =>
                          add({
                            kind: "group",
                            id: g.id,
                            label: `${g.name} (${g.memberCount} kişi)`,
                          })
                        }
                      >
                        Grup: {g.name} ({g.memberCount} kişi)
                      </button>
                    </li>
                  ))}
                  {found.users.map((u) => (
                    <li key={u.id}>
                      <button
                        type="button"
                        className="hover:bg-muted w-full px-3 py-1.5 text-left"
                        onClick={() =>
                          add({ kind: "user", id: u.id, label: u.displayName })
                        }
                      >
                        {u.displayName}{" "}
                        <span className="text-muted-foreground">{u.email}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {picked.length > 0 && (
              <ul aria-label="Seçilenler" className="flex flex-wrap gap-2">
                {picked.map((p) => (
                  <li key={`${p.kind}-${p.id}`}>
                    <Badge variant="secondary" className="gap-1">
                      {p.label}
                      <button
                        type="button"
                        aria-label={`${p.label} seçimini kaldır`}
                        onClick={() =>
                          setPicked((l) => l.filter((x) => x !== p))
                        }
                      >
                        ×
                      </button>
                    </Badge>
                  </li>
                ))}
              </ul>
            )}

            <div className="space-y-1">
              <Label htmlFor="assign-due">Son tarih (isteğe bağlı)</Label>
              <Input
                id="assign-due"
                type="date"
                value={due}
                onChange={(e) => setDue(e.target.value)}
              />
              <p className="text-muted-foreground text-xs">
                Tarih girmezseniz hatırlatma gönderilmez.
              </p>
            </div>

            <DialogFooter>
              <Button
                type="button"
                variant="ghost"
                onClick={() => close(false)}
              >
                Vazgeç
              </Button>
              <Button
                type="submit"
                disabled={busy || !courseId || picked.length === 0}
              >
                Ata
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

export function AssignmentsView() {
  const { toast } = useToast();
  const [rows, setRows] = useState<AssignmentRowDto[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState("");
  const [overdue, setOverdue] = useState(false);
  const [creating, setCreating] = useState(false);
  const [cancelling, setCancelling] = useState<AssignmentRowDto | null>(null);

  const load = useCallback(async () => {
    const params = new URLSearchParams();
    if (status) params.set("status", status);
    if (overdue) params.set("overdue", "true");
    try {
      setError(null);
      setRows(
        await getJson<AssignmentRowDto[]>(`/api/v1/assignments?${params}`),
      );
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Atamalar yüklenemedi.");
    }
  }, [status, overdue]);
  useEffect(() => {
    void load();
  }, [load]);

  async function cancel(row: AssignmentRowDto) {
    try {
      await deleteJson(`/api/v1/assignments/${row.id}`, opts);
      toast({ title: "Atama iptal edildi." });
      await load();
    } catch (err) {
      toast({
        title: err instanceof ApiError ? err.message : "İptal edilemedi.",
        variant: "destructive",
      });
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-wrap items-end gap-3">
          <div className="space-y-1">
            <Label htmlFor="filter-status">Durum</Label>
            <select
              id="filter-status"
              className={selectClass}
              value={status}
              onChange={(e) => setStatus(e.target.value)}
            >
              <option value="">Tümü</option>
              {Object.entries(STATUS_LABEL).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </div>
          <label className="flex items-center gap-2 pb-2 text-sm">
            <input
              type="checkbox"
              checked={overdue}
              onChange={(e) => setOverdue(e.target.checked)}
            />
            Yalnızca gecikenler
          </label>
        </div>
        <Button onClick={() => setCreating(true)}>
          <Plus aria-hidden /> Yeni atama
        </Button>
      </div>

      {error && <ErrorState message={error} onRetry={load} />}
      {!error && rows === null && (
        <p className="text-muted-foreground text-sm">Yükleniyor…</p>
      )}
      {!error && rows?.length === 0 && (
        <EmptyState icon={ClipboardList} title="Henüz atama yok." />
      )}
      {rows && rows.length > 0 && (
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full text-sm">
            <thead className="bg-muted/50 text-left">
              <tr>
                <th className="px-3 py-2 font-medium">Kişi</th>
                <th className="px-3 py-2 font-medium">Kurs</th>
                <th className="px-3 py-2 font-medium">Atayan</th>
                <th className="px-3 py-2 font-medium">Son tarih</th>
                <th className="px-3 py-2 font-medium">İlerleme</th>
                <th className="px-3 py-2 font-medium">Durum</th>
                <th className="px-3 py-2">
                  <span className="sr-only">İşlemler</span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {rows.map((r) => (
                <tr key={r.id}>
                  <td className="px-3 py-2">
                    {r.userName}
                    <div className="text-muted-foreground text-xs">
                      {r.userEmail}
                    </div>
                  </td>
                  <td className="px-3 py-2">{r.courseTitle}</td>
                  <td className="px-3 py-2">{r.assignedByName ?? "—"}</td>
                  <td className="px-3 py-2">
                    {r.dueAt ? formatDate(r.dueAt) : "—"}{" "}
                    {r.overdue && <Badge variant="destructive">Gecikti</Badge>}
                  </td>
                  <td className="px-3 py-2">%{r.progressPercent}</td>
                  <td className="px-3 py-2">{STATUS_LABEL[r.status]}</td>
                  <td className="px-3 py-2 text-right">
                    {r.status === "ACTIVE" && (
                      <Button
                        variant="ghost"
                        size="sm"
                        aria-label={`${r.userName} için ${r.courseTitle} atamasını iptal et`}
                        onClick={() => setCancelling(r)}
                      >
                        İptal et
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <AssignDialog
        open={creating}
        onOpenChange={setCreating}
        onDone={() => void load()}
      />
      <ConfirmationDialog
        open={cancelling !== null}
        onOpenChange={(o) => !o && setCancelling(null)}
        title="Atama iptal edilsin mi?"
        description={
          cancelling
            ? `${cancelling.userName} için "${cancelling.courseTitle}" atamasını iptal ediyorsunuz. Kişiye bildirim gider.`
            : ""
        }
        confirmLabel="İptal et"
        cancelLabel="Vazgeç"
        variant="destructive"
        onConfirm={() => {
          const row = cancelling;
          setCancelling(null);
          if (row) void cancel(row);
        }}
      />
    </div>
  );
}
