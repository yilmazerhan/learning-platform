"use client";

import { useCallback, useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { ConfirmationDialog } from "@/components/app/confirmation-dialog";
import { useToast } from "@/hooks/use-toast";
import {
  ApiError,
  CSRF_COOKIE_NAME,
  getJson,
  postJson,
} from "@/lib/api-client";
import type {
  VersionDiffDto,
  WorkflowAction,
  WorkflowDto,
} from "@/modules/catalog";
import { VERSION_STATUS_LABEL } from "../../courses-view";

const opts = { csrfCookieName: CSRF_COOKIE_NAME };

const LABEL: Record<WorkflowAction, string> = {
  SUBMIT: "İncelemeye gönder",
  WITHDRAW: "Geri çek",
  APPROVE: "Onayla",
  REQUEST_CHANGES: "Düzeltme iste",
  PUBLISH: "Yayımla",
};

const DONE: Record<WorkflowAction, string> = {
  SUBMIT: "Sürüm incelemeye gönderildi.",
  WITHDRAW: "Sürüm geri çekildi.",
  APPROVE: "Sürüm onaylandı.",
  REQUEST_CHANGES: "Düzeltme istendi.",
  PUBLISH: "Sürüm yayımlandı.",
};

/** Publish workflow for the version being edited: status, what blocks it, the next step, history and comparison. */
export function WorkflowPanel({
  courseId,
  refreshKey,
  onChanged,
}: {
  courseId: string;
  /** Changes whenever the course content does, so readiness is re-evaluated. */
  refreshKey: string;
  onChanged: () => Promise<void>;
}) {
  const { toast } = useToast();
  const [flow, setFlow] = useState<WorkflowDto | null>(null);
  const [confirmPublish, setConfirmPublish] = useState(false);
  const [asking, setAsking] = useState(false);
  const [comment, setComment] = useState("");
  const [diff, setDiff] = useState<VersionDiffDto | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setFlow(
        await getJson<WorkflowDto>(`/api/v1/courses/${courseId}/workflow`),
      );
    } catch {
      /* the panel simply stays as it was */
    }
  }, [courseId]);

  useEffect(() => void load(), [load, refreshKey]);

  async function run(action: WorkflowAction, note?: string) {
    if (!flow) return;
    setBusy(true);
    try {
      setFlow(
        await postJson<WorkflowDto>(
          `/api/v1/courses/${courseId}/workflow`,
          {
            action,
            versionId: flow.versionId,
            ...(note ? { comment: note } : {}),
          },
          opts,
        ),
      );
      toast({ title: DONE[action] });
      setAsking(false);
      setComment("");
      await onChanged();
    } catch (err) {
      const issues =
        err instanceof ApiError && err.details?.length
          ? ` ${err.details.map((d) => d.message).join(" ")}`
          : "";
      toast({
        title:
          (err instanceof ApiError ? err.message : "İşlem yapılamadı.") +
          issues,
        variant: "destructive",
      });
      await load();
    } finally {
      setBusy(false);
    }
  }

  async function openDraft() {
    setBusy(true);
    try {
      await postJson(`/api/v1/courses/${courseId}/versions`, {}, opts);
      toast({ title: "Yeni taslak sürüm açıldı." });
      await onChanged();
      await load();
    } catch (err) {
      toast({
        title: err instanceof ApiError ? err.message : "Sürüm açılamadı.",
        variant: "destructive",
      });
    } finally {
      setBusy(false);
    }
  }

  async function toggleDiff() {
    if (diff) return setDiff(null);
    try {
      setDiff(
        await getJson<VersionDiffDto>(
          `/api/v1/courses/${courseId}/versions/compare`,
        ),
      );
    } catch {
      toast({
        title: "Karşılaştırılacak yayındaki bir sürüm yok.",
        variant: "destructive",
      });
    }
  }

  if (!flow) return null;
  const has = (a: WorkflowAction) => flow.actions.includes(a);
  const current = flow.versions.find((v) => v.isCurrent);
  const canCompare =
    flow.publishedNumber !== null && current && !current.isPublished;

  return (
    <section
      aria-labelledby="workflow-title"
      className="space-y-3 rounded-lg border p-4"
    >
      <div className="flex flex-wrap items-center gap-2">
        <h2 id="workflow-title" className="text-lg font-semibold">
          Yayın
        </h2>
        <Badge variant={flow.status === "PUBLISHED" ? "success" : "outline"}>
          Sürüm {current?.number}: {VERSION_STATUS_LABEL[flow.status]}
        </Badge>
        {flow.publishedNumber !== null && !current?.isPublished && (
          <span className="text-muted-foreground text-xs">
            Yayında olan: sürüm {flow.publishedNumber}
          </span>
        )}
      </div>

      {flow.status === "IN_REVIEW" && (
        <p className="text-sm">
          {flow.submittedByName ?? "Eğitmen"} inceleme için gönderdi.
        </p>
      )}
      {flow.status === "CHANGES_REQUESTED" && flow.reviewNote && (
        <p
          role="status"
          className="bg-muted rounded-md border px-3 py-2 text-sm"
        >
          <strong>Düzeltme isteği:</strong> {flow.reviewNote}
        </p>
      )}
      {flow.issues.length > 0 && (
        <div className="text-sm">
          <p className="font-medium">Yayına hazır olması için:</p>
          <ul className="text-muted-foreground list-disc pl-5">
            {flow.issues.map((i) => (
              <li key={i}>{i}</li>
            ))}
          </ul>
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        {has("SUBMIT") && (
          <Button disabled={busy} onClick={() => void run("SUBMIT")}>
            {LABEL.SUBMIT}
          </Button>
        )}
        {has("PUBLISH") && (
          <Button disabled={busy} onClick={() => setConfirmPublish(true)}>
            {LABEL.PUBLISH}
          </Button>
        )}
        {has("APPROVE") && (
          <Button disabled={busy} onClick={() => void run("APPROVE")}>
            {LABEL.APPROVE}
          </Button>
        )}
        {has("REQUEST_CHANGES") && (
          <Button
            variant="outline"
            disabled={busy}
            onClick={() => setAsking(true)}
          >
            {LABEL.REQUEST_CHANGES}
          </Button>
        )}
        {has("WITHDRAW") && (
          <Button
            variant="outline"
            disabled={busy}
            onClick={() => void run("WITHDRAW")}
          >
            {LABEL.WITHDRAW}
          </Button>
        )}
        {flow.canOpenDraft && (
          <Button
            variant="outline"
            disabled={busy}
            onClick={() => void openDraft()}
          >
            Yeni sürüm aç
          </Button>
        )}
        {canCompare && (
          <Button variant="ghost" onClick={() => void toggleDiff()}>
            {diff ? "Karşılaştırmayı gizle" : "Yayındakiyle karşılaştır"}
          </Button>
        )}
      </div>

      {asking && (
        <form
          className="space-y-2"
          onSubmit={(e) => {
            e.preventDefault();
            void run("REQUEST_CHANGES", comment);
          }}
        >
          <Label htmlFor="review-comment">Ne değişmeli?</Label>
          <Textarea
            id="review-comment"
            value={comment}
            maxLength={2000}
            onChange={(e) => setComment(e.target.value)}
          />
          <div className="flex gap-2">
            <Button type="submit" disabled={busy || !comment.trim()}>
              Gönder
            </Button>
            <Button
              type="button"
              variant="ghost"
              onClick={() => setAsking(false)}
            >
              Vazgeç
            </Button>
          </div>
        </form>
      )}

      {diff && (
        <div aria-label="Sürüm karşılaştırması" className="space-y-2 text-sm">
          <p className="font-medium">
            Sürüm {diff.from.number} → sürüm {diff.to.number}
          </p>
          {diff.details.map((d) => (
            <p key={d.field}>
              {d.field}: <s>{d.from || "—"}</s> → {d.to || "—"}
            </p>
          ))}
          {diff.sections.added.map((t) => (
            <p key={`sa-${t}`}>+ Bölüm: {t}</p>
          ))}
          {diff.sections.removed.map((t) => (
            <p key={`sr-${t}`}>− Bölüm: {t}</p>
          ))}
          {diff.lessons.added.map((l) => (
            <p key={`la-${l.title}`}>
              + Ders: {l.title} ({l.section})
            </p>
          ))}
          {diff.lessons.removed.map((l) => (
            <p key={`lr-${l.title}`}>
              − Ders: {l.title} ({l.section})
            </p>
          ))}
          {diff.lessons.changed.map((l) => (
            <p key={`lc-${l.title}`}>
              ~ {l.title}: {l.changes.join("; ")}
            </p>
          ))}
          {diff.details.length === 0 &&
            diff.sections.added.length + diff.sections.removed.length === 0 &&
            diff.lessons.added.length +
              diff.lessons.removed.length +
              diff.lessons.changed.length ===
              0 && <p className="text-muted-foreground">Fark yok.</p>}
        </div>
      )}

      {flow.versions.length > 1 && (
        <details className="text-sm">
          <summary className="cursor-pointer">Sürüm geçmişi</summary>
          <ul className="mt-2 space-y-1">
            {flow.versions.map((v) => (
              <li key={v.id}>
                Sürüm {v.number} · {VERSION_STATUS_LABEL[v.status]}
                {v.publishedAt &&
                  ` · ${new Date(v.publishedAt).toLocaleDateString("tr-TR")}`}
              </li>
            ))}
          </ul>
        </details>
      )}

      <ConfirmationDialog
        open={confirmPublish}
        onOpenChange={setConfirmPublish}
        title="Sürüm yayımlansın mı?"
        description={
          flow.publishedNumber !== null
            ? `Sürüm ${current?.number} yayına alınır; sürüm ${flow.publishedNumber} arşivlenir. Yayındaki sürüm bundan sonra değiştirilemez.`
            : `Sürüm ${current?.number} yayına alınır ve bundan sonra değiştirilemez; düzenlemek için yeni bir sürüm açarsınız.`
        }
        confirmLabel="Yayımla"
        cancelLabel="Vazgeç"
        onConfirm={() => {
          setConfirmPublish(false);
          void run("PUBLISH");
        }}
      />
    </section>
  );
}
