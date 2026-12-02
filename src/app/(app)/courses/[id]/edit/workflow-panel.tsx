"use client";

import { useCallback, useEffect, useState } from "react";
import { useFormatter, useTranslations } from "next-intl";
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

const opts = { csrfCookieName: CSRF_COOKIE_NAME };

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
  const t = useTranslations("editorWorkflow");
  const tc = useTranslations("common");
  const format = useFormatter();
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
      toast({ title: t(`done.${action}`) });
      setAsking(false);
      setComment("");
      await onChanged();
    } catch (err) {
      const issues =
        err instanceof ApiError && err.details?.length
          ? ` ${err.details.map((d) => d.message).join(" ")}`
          : "";
      toast({
        title: (err instanceof ApiError ? err.message : t("failed")) + issues,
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
      toast({ title: t("draftOpened") });
      await onChanged();
      await load();
    } catch (err) {
      toast({
        title: err instanceof ApiError ? err.message : t("openDraftFailed"),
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
        title: t("noPublishedToCompare"),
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
          {t("title")}
        </h2>
        <Badge variant={flow.status === "PUBLISHED" ? "success" : "outline"}>
          {t("versionBadge", {
            number: current?.number ?? 0,
            status: t(`status.${flow.status}`),
          })}
        </Badge>
        {flow.publishedNumber !== null && !current?.isPublished && (
          <span className="text-muted-foreground text-xs">
            {t("publishedVersion", { number: flow.publishedNumber })}
          </span>
        )}
      </div>

      {flow.status === "IN_REVIEW" && (
        <p className="text-sm">
          {t("submittedBy", {
            name: flow.submittedByName ?? t("instructorFallback"),
          })}
        </p>
      )}
      {flow.status === "CHANGES_REQUESTED" && flow.reviewNote && (
        <p
          role="status"
          className="bg-muted rounded-md border px-3 py-2 text-sm"
        >
          <strong>{t("changesRequestedLabel")}</strong> {flow.reviewNote}
        </p>
      )}
      {flow.issues.length > 0 && (
        <div className="text-sm">
          <p className="font-medium">{t("readyHeading")}</p>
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
            {t("action.SUBMIT")}
          </Button>
        )}
        {has("PUBLISH") && (
          <Button disabled={busy} onClick={() => setConfirmPublish(true)}>
            {t("action.PUBLISH")}
          </Button>
        )}
        {has("APPROVE") && (
          <Button disabled={busy} onClick={() => void run("APPROVE")}>
            {t("action.APPROVE")}
          </Button>
        )}
        {has("REQUEST_CHANGES") && (
          <Button
            variant="outline"
            disabled={busy}
            onClick={() => setAsking(true)}
          >
            {t("action.REQUEST_CHANGES")}
          </Button>
        )}
        {has("WITHDRAW") && (
          <Button
            variant="outline"
            disabled={busy}
            onClick={() => void run("WITHDRAW")}
          >
            {t("action.WITHDRAW")}
          </Button>
        )}
        {flow.canOpenDraft && (
          <Button
            variant="outline"
            disabled={busy}
            onClick={() => void openDraft()}
          >
            {t("openDraft")}
          </Button>
        )}
        {canCompare && (
          <Button variant="ghost" onClick={() => void toggleDiff()}>
            {diff ? t("hideDiff") : t("showDiff")}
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
          <Label htmlFor="review-comment">{t("whatShouldChange")}</Label>
          <Textarea
            id="review-comment"
            value={comment}
            maxLength={2000}
            onChange={(e) => setComment(e.target.value)}
          />
          <div className="flex gap-2">
            <Button type="submit" disabled={busy || !comment.trim()}>
              {t("send")}
            </Button>
            <Button
              type="button"
              variant="ghost"
              onClick={() => setAsking(false)}
            >
              {tc("cancel")}
            </Button>
          </div>
        </form>
      )}

      {diff && (
        <div aria-label={t("diffLabel")} className="space-y-2 text-sm">
          <p className="font-medium">
            {t("diffRange", { from: diff.from.number, to: diff.to.number })}
          </p>
          {diff.details.map((d) => (
            <p key={d.field}>
              {d.field}: <s>{d.from || "—"}</s> → {d.to || "—"}
            </p>
          ))}
          {diff.sections.added.map((title) => (
            <p key={`sa-${title}`}>{t("sectionAdded", { title })}</p>
          ))}
          {diff.sections.removed.map((title) => (
            <p key={`sr-${title}`}>{t("sectionRemoved", { title })}</p>
          ))}
          {diff.lessons.added.map((l) => (
            <p key={`la-${l.title}`}>
              {t("lessonAdded", { title: l.title, section: l.section })}
            </p>
          ))}
          {diff.lessons.removed.map((l) => (
            <p key={`lr-${l.title}`}>
              {t("lessonRemoved", { title: l.title, section: l.section })}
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
              0 && <p className="text-muted-foreground">{t("noDiff")}</p>}
        </div>
      )}

      {flow.versions.length > 1 && (
        <details className="text-sm">
          <summary className="cursor-pointer">{t("history")}</summary>
          <ul className="mt-2 space-y-1">
            {flow.versions.map((v) => (
              <li key={v.id}>
                {v.publishedAt
                  ? t("historyItemDated", {
                      number: v.number,
                      status: t(`status.${v.status}`),
                      date: format.dateTime(new Date(v.publishedAt), {
                        year: "numeric",
                        month: "numeric",
                        day: "numeric",
                      }),
                    })
                  : t("historyItem", {
                      number: v.number,
                      status: t(`status.${v.status}`),
                    })}
              </li>
            ))}
          </ul>
        </details>
      )}

      <ConfirmationDialog
        open={confirmPublish}
        onOpenChange={setConfirmPublish}
        title={t("publishTitle")}
        description={
          flow.publishedNumber !== null
            ? t("publishReplaces", {
                number: current?.number ?? 0,
                previous: flow.publishedNumber,
              })
            : t("publishFirst", { number: current?.number ?? 0 })
        }
        confirmLabel={t("action.PUBLISH")}
        cancelLabel={tc("cancel")}
        onConfirm={() => {
          setConfirmPublish(false);
          void run("PUBLISH");
        }}
      />
    </section>
  );
}
