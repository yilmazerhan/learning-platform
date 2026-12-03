"use client";

import { useState } from "react";
import { ClipboardCheck } from "lucide-react";
import { useTranslations } from "next-intl";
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
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import {
  ApiError,
  CSRF_COOKIE_NAME,
  deleteJson,
  getJson,
  putJson,
} from "@/lib/api-client";
import type { QuizDefinitionDto } from "@/modules/assessments";
import type { SectionQuizSummaryDto } from "@/modules/catalog";

type Kind = "SINGLE" | "MULTI" | "TRUE_FALSE";
interface DraftQuestion {
  key?: string;
  kind: Kind;
  text: string;
  choices: { text: string; isCorrect: boolean }[];
}

const KINDS: Kind[] = ["SINGLE", "MULTI", "TRUE_FALSE"];
const selectClass =
  "border-input bg-background h-9 rounded-md border px-3 text-sm";
const opts = { csrfCookieName: CSRF_COOKIE_NAME };

const blankQuestion = (
  kind: Kind,
  labels: { yes: string; no: string },
): DraftQuestion =>
  kind === "TRUE_FALSE"
    ? {
        kind,
        text: "",
        choices: [
          { text: labels.yes, isCorrect: true },
          { text: labels.no, isCorrect: false },
        ],
      }
    : {
        kind,
        text: "",
        choices: [
          { text: "", isCorrect: true },
          { text: "", isCorrect: false },
        ],
      };

/** The section's quiz: a button that opens the editor. */
export function QuizEditor({
  courseId,
  sectionId,
  sectionTitle,
  quiz,
  disabled,
  canTuneAttempts,
  onSaved,
}: {
  courseId: string;
  sectionId: string;
  sectionTitle: string;
  quiz: SectionQuizSummaryDto | null;
  disabled: boolean;
  canTuneAttempts: boolean;
  onSaved: () => Promise<void>;
}) {
  const t = useTranslations("editorQuiz");
  const tc = useTranslations("common");
  const blank = (kind: Kind = "SINGLE") =>
    blankQuestion(kind, { yes: t("true"), no: t("false") });
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [passRate, setPassRate] = useState("");
  const [maxAttempts, setMaxAttempts] = useState("");
  const [shuffleQuestions, setShuffleQuestions] = useState(false);
  const [shuffleChoices, setShuffleChoices] = useState(false);
  const [questions, setQuestions] = useState<DraftQuestion[]>([blank()]);
  const [errors, setErrors] = useState<string[]>([]);
  const [defaults, setDefaults] = useState<{
    pass: number;
    attempts: number;
  } | null>(null);
  const base = `/api/v1/courses/${courseId}/sections/${sectionId}/quiz`;

  async function openEditor() {
    setErrors([]);
    setOpen(true);
    if (!quiz) {
      setPassRate("");
      setMaxAttempts("");
      setShuffleQuestions(false);
      setShuffleChoices(false);
      setQuestions([blank()]);
      return;
    }
    setLoading(true);
    try {
      const def = await getJson<QuizDefinitionDto>(base);
      setPassRate(def.passRate === null ? "" : String(def.passRate));
      setMaxAttempts(def.maxAttempts === null ? "" : String(def.maxAttempts));
      setShuffleQuestions(def.shuffleQuestions);
      setShuffleChoices(def.shuffleChoices);
      setQuestions(def.questions.map((q) => ({ ...q })));
      setDefaults({
        pass: def.effectivePassRate,
        attempts: def.effectiveMaxAttempts,
      });
    } catch {
      toast({ title: t("loadFailed"), variant: "destructive" });
      setOpen(false);
    } finally {
      setLoading(false);
    }
  }

  const update = (i: number, patch: Partial<DraftQuestion>) =>
    setQuestions((qs) => qs.map((q, j) => (j === i ? { ...q, ...patch } : q)));
  const setChoice = (
    i: number,
    k: number,
    patch: Partial<{ text: string; isCorrect: boolean }>,
  ) =>
    setQuestions((qs) =>
      qs.map((q, j) =>
        j !== i
          ? q
          : {
              ...q,
              choices: q.choices.map((c, m) => {
                if (m === k) return { ...c, ...patch };
                // One right answer for single and true/false: ticking one clears the others.
                return patch.isCorrect && q.kind !== "MULTI"
                  ? { ...c, isCorrect: false }
                  : c;
              }),
            },
      ),
    );

  async function save() {
    setErrors([]);
    try {
      await putJson(
        base,
        {
          passRate: passRate === "" ? null : Number(passRate),
          ...(canTuneAttempts
            ? { maxAttempts: maxAttempts === "" ? null : Number(maxAttempts) }
            : {}),
          shuffleQuestions,
          shuffleChoices,
          questions,
        },
        opts,
      );
      toast({ title: t("savedToast") });
      setOpen(false);
      await onSaved();
    } catch (err) {
      setErrors(
        err instanceof ApiError
          ? err.details?.length
            ? err.details.map((d) => d.message)
            : [err.message]
          : [t("saveFailed")],
      );
    }
  }

  async function remove() {
    try {
      await deleteJson(base, opts);
      toast({ title: t("deletedToast") });
      setOpen(false);
      await onSaved();
    } catch (err) {
      toast({
        title: err instanceof ApiError ? err.message : t("deleteFailed"),
        variant: "destructive",
      });
    }
  }

  return (
    <>
      <Button
        type="button"
        variant="outline"
        size="sm"
        aria-label={t("buttonAria", { title: sectionTitle })}
        onClick={() => void openEditor()}
      >
        <ClipboardCheck aria-hidden />
        {quiz
          ? t("buttonCount", { count: quiz.questionCount })
          : disabled
            ? t("none")
            : t("add")}
      </Button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              {t("dialogTitle", { title: sectionTitle })}
            </DialogTitle>
            <DialogDescription>{t("dialogDescription")}</DialogDescription>
          </DialogHeader>
          {loading ? (
            <p className="text-muted-foreground text-sm">{tc("loading")}</p>
          ) : (
            <form
              className="space-y-4"
              onSubmit={(e) => {
                e.preventDefault();
                void save();
              }}
            >
              <fieldset disabled={disabled} className="space-y-4">
                <div className="flex flex-wrap items-end gap-4">
                  <div className="space-y-1">
                    <Label htmlFor="quiz-pass">{t("passRate")}</Label>
                    <Input
                      id="quiz-pass"
                      type="number"
                      min={1}
                      max={100}
                      className="w-28"
                      placeholder={
                        defaults ? String(defaults.pass) : t("passPlaceholder")
                      }
                      value={passRate}
                      onChange={(e) => setPassRate(e.target.value)}
                    />
                    <p className="text-muted-foreground text-xs">
                      {t("passHint")}
                    </p>
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="quiz-attempts">{t("attempts")}</Label>
                    <Input
                      id="quiz-attempts"
                      type="number"
                      min={1}
                      max={20}
                      className="w-28"
                      placeholder={
                        defaults
                          ? String(defaults.attempts)
                          : t("attemptsPlaceholder")
                      }
                      value={maxAttempts}
                      disabled={!canTuneAttempts}
                      onChange={(e) => setMaxAttempts(e.target.value)}
                    />
                    <p className="text-muted-foreground text-xs">
                      {canTuneAttempts
                        ? t("attemptsHintAdmin")
                        : t("attemptsHintLocked")}
                    </p>
                  </div>
                  <label className="flex items-center gap-2 pb-6 text-sm">
                    <input
                      type="checkbox"
                      checked={shuffleQuestions}
                      onChange={(e) => setShuffleQuestions(e.target.checked)}
                    />
                    {t("shuffleQuestions")}
                  </label>
                  <label className="flex items-center gap-2 pb-6 text-sm">
                    <input
                      type="checkbox"
                      checked={shuffleChoices}
                      onChange={(e) => setShuffleChoices(e.target.checked)}
                    />
                    {t("shuffleChoices")}
                  </label>
                </div>

                <ol className="space-y-4">
                  {questions.map((q, i) => (
                    <li key={i} className="space-y-2 rounded-lg border p-3">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-medium">
                          {t("question", { n: i + 1 })}
                        </span>
                        <select
                          aria-label={t("questionType", { n: i + 1 })}
                          className={selectClass}
                          value={q.kind}
                          onChange={(e) => {
                            const kind = e.target.value as Kind;
                            update(i, {
                              ...blank(kind),
                              text: q.text,
                              key: q.key,
                            });
                          }}
                        >
                          {KINDS.map((k) => (
                            <option key={k} value={k}>
                              {t(`kind.${k}`)}
                            </option>
                          ))}
                        </select>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          aria-label={t("questionDelete", { n: i + 1 })}
                          disabled={questions.length === 1}
                          onClick={() =>
                            setQuestions((qs) => qs.filter((_, j) => j !== i))
                          }
                        >
                          {tc("delete")}
                        </Button>
                      </div>
                      <Textarea
                        aria-label={t("questionText", { n: i + 1 })}
                        value={q.text}
                        maxLength={1000}
                        onChange={(e) => update(i, { text: e.target.value })}
                      />
                      <ul className="space-y-1.5">
                        {q.choices.map((c, k) => (
                          <li key={k} className="flex items-center gap-2">
                            <input
                              type={q.kind === "MULTI" ? "checkbox" : "radio"}
                              name={`q${i}-right`}
                              aria-label={t("choiceCorrect", {
                                n: i + 1,
                                k: k + 1,
                              })}
                              checked={c.isCorrect}
                              onChange={(e) =>
                                setChoice(i, k, { isCorrect: e.target.checked })
                              }
                            />
                            <Input
                              aria-label={t("choiceText", {
                                n: i + 1,
                                k: k + 1,
                              })}
                              value={c.text}
                              maxLength={500}
                              readOnly={q.kind === "TRUE_FALSE"}
                              onChange={(e) =>
                                setChoice(i, k, { text: e.target.value })
                              }
                            />
                            {q.kind !== "TRUE_FALSE" &&
                              q.choices.length > 2 && (
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="sm"
                                  aria-label={t("choiceDelete", {
                                    n: i + 1,
                                    k: k + 1,
                                  })}
                                  onClick={() =>
                                    update(i, {
                                      choices: q.choices.filter(
                                        (_, m) => m !== k,
                                      ),
                                    })
                                  }
                                >
                                  ×
                                </Button>
                              )}
                          </li>
                        ))}
                      </ul>
                      {q.kind !== "TRUE_FALSE" && q.choices.length < 10 && (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() =>
                            update(i, {
                              choices: [
                                ...q.choices,
                                { text: "", isCorrect: false },
                              ],
                            })
                          }
                        >
                          {t("addChoice")}
                        </Button>
                      )}
                    </li>
                  ))}
                </ol>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setQuestions((qs) => [...qs, blank()])}
                >
                  {t("addQuestion")}
                </Button>
              </fieldset>

              {errors.length > 0 && (
                <div role="alert" className="text-destructive text-sm">
                  <ul className="list-disc pl-5">
                    {[...new Set(errors)].map((m) => (
                      <li key={m}>{m}</li>
                    ))}
                  </ul>
                </div>
              )}
              <DialogFooter>
                {quiz && !disabled && (
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() => void remove()}
                  >
                    {t("deleteQuiz")}
                  </Button>
                )}
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => setOpen(false)}
                >
                  {tc("close")}
                </Button>
                {!disabled && <Button type="submit">{tc("save")}</Button>}
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
