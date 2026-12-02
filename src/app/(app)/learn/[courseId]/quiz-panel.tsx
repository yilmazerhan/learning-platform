"use client";

import { useEffect, useState } from "react";
import { CheckCircle2, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ApiError, CSRF_COOKIE_NAME, postJson } from "@/lib/api-client";
import type { AttemptDto, AttemptResultDto } from "@/modules/assessments";

const opts = { csrfCookieName: CSRF_COOKIE_NAME };

/** Takes one attempt of a section's quiz and shows how it went. */
export function QuizPanel({
  quizId,
  sectionTitle,
  onDone,
  onClose,
}: {
  quizId: string;
  sectionTitle: string;
  /** Called once the attempt is scored, so the curriculum can refresh. */
  onDone: (result: AttemptResultDto) => void;
  onClose: () => void;
}) {
  const [attempt, setAttempt] = useState<AttemptDto | null>(null);
  const [picked, setPicked] = useState<Record<string, string[]>>({});
  const [result, setResult] = useState<AttemptResultDto | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let current = true;
    postJson<AttemptDto>(`/api/v1/quizzes/${quizId}/attempts`, {}, opts)
      .then((a) => current && setAttempt(a))
      .catch(
        (err) =>
          current &&
          setError(err instanceof ApiError ? err.message : "Sınav açılamadı."),
      );
    return () => {
      current = false;
    };
  }, [quizId]);

  function toggle(questionId: string, choiceId: string, multi: boolean) {
    setPicked((p) => {
      const now = p[questionId] ?? [];
      if (!multi) return { ...p, [questionId]: [choiceId] };
      return {
        ...p,
        [questionId]: now.includes(choiceId)
          ? now.filter((c) => c !== choiceId)
          : [...now, choiceId],
      };
    });
  }

  async function submit() {
    if (!attempt) return;
    setBusy(true);
    setError(null);
    try {
      const r = await postJson<AttemptResultDto>(
        `/api/v1/attempts/${attempt.id}/submit`,
        {
          answers: Object.entries(picked).map(([questionId, choiceIds]) => ({
            questionId,
            choiceIds,
          })),
        },
        opts,
      );
      setResult(r);
      onDone(r);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Sınav gönderilemedi.");
    } finally {
      setBusy(false);
    }
  }

  if (error && !attempt) {
    return (
      <div className="space-y-3">
        <p role="alert" className="text-destructive text-sm">
          {error}
        </p>
        <Button variant="outline" onClick={onClose}>
          Derse dön
        </Button>
      </div>
    );
  }
  if (!attempt)
    return <p className="text-muted-foreground text-sm">Sınav açılıyor…</p>;

  if (result) {
    const right = new Map(
      (result.correctAnswers ?? []).map((a) => [
        a.questionId,
        new Set(a.choiceIds),
      ]),
    );
    return (
      <section aria-labelledby="quiz-result" className="space-y-4">
        <h2 id="quiz-result" className="text-lg font-semibold">
          {sectionTitle}: sonuç
        </h2>
        <p
          role="status"
          className={`rounded-md border px-3 py-2 text-sm ${result.passed ? "bg-success/10" : "bg-destructive/10"}`}
        >
          {result.passed ? "Geçtiniz." : "Geçemediniz."} Puanınız{" "}
          <strong>%{result.scorePercent}</strong> ({result.correctCount} /{" "}
          {result.total} doğru). Geçme yüzdesi %{result.passRate}.
        </p>
        {result.courseCompleted && (
          <p
            role="status"
            className="bg-success/10 rounded-md border px-3 py-2 text-sm font-medium"
          >
            Tebrikler, eğitimi tamamladınız.
          </p>
        )}
        {!result.passed && !result.rewatchRequired && (
          <p className="text-sm">
            Kalan deneme hakkınız: <strong>{result.attemptsLeft}</strong>.
          </p>
        )}
        {result.rewatchRequired && (
          <p
            role="alert"
            className="rounded-md border border-orange-400 bg-orange-50 px-3 py-2 text-sm text-orange-900"
          >
            Deneme hakkınız bitti. Yeni deneme için bu bölümün videolarını
            yeniden izlemeniz gerekiyor; izledikten sonra hakkınız baştan
            başlar.
          </p>
        )}
        <ol className="space-y-2">
          {attempt.questions.map((q, i) => {
            const verdict = result.perQuestion.find(
              (p) => p.questionId === q.id,
            );
            return (
              <li
                key={q.id}
                className="space-y-1 rounded-lg border p-3 text-sm"
              >
                <p className="flex items-start gap-2 font-medium">
                  {verdict?.correct ? (
                    <CheckCircle2
                      className="text-success mt-0.5 size-4 shrink-0"
                      aria-label="Doğru"
                    />
                  ) : (
                    <XCircle
                      className="text-destructive mt-0.5 size-4 shrink-0"
                      aria-label="Yanlış"
                    />
                  )}
                  <span>
                    {i + 1}. {q.text}
                  </span>
                </p>
                {right.has(q.id) && (
                  <p className="text-muted-foreground">
                    Doğru cevap:{" "}
                    {q.choices
                      .filter((c) => right.get(q.id)?.has(c.id))
                      .map((c) => c.text)
                      .join(", ")}
                  </p>
                )}
              </li>
            );
          })}
        </ol>
        <Button onClick={onClose}>
          {result.passed
            ? "Derslere dön"
            : result.rewatchRequired
              ? "Videolara dön"
              : "Derse dön"}
        </Button>
      </section>
    );
  }

  return (
    <form
      aria-labelledby="quiz-title"
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <h2 id="quiz-title" className="text-lg font-semibold">
        {sectionTitle}: sınav
      </h2>
      <p className="text-muted-foreground text-sm">
        Deneme {attempt.attemptNo} / {attempt.maxAttempts} · Geçme yüzdesi %
        {attempt.passRate}
      </p>
      <ol className="space-y-4">
        {attempt.questions.map((q, i) => {
          const multi = q.kind === "MULTI";
          return (
            <li key={q.id}>
              <fieldset className="space-y-2 rounded-lg border p-3">
                <legend className="px-1 text-sm font-medium">
                  {i + 1}. {q.text}
                  {multi && (
                    <span className="text-muted-foreground font-normal">
                      {" "}
                      (birden fazla seçebilirsiniz)
                    </span>
                  )}
                </legend>
                {q.choices.map((c) => (
                  <label key={c.id} className="flex items-center gap-2 text-sm">
                    <input
                      type={multi ? "checkbox" : "radio"}
                      name={`q-${q.id}`}
                      checked={(picked[q.id] ?? []).includes(c.id)}
                      onChange={() => toggle(q.id, c.id, multi)}
                    />
                    {c.text}
                  </label>
                ))}
              </fieldset>
            </li>
          );
        })}
      </ol>
      {error && (
        <p role="alert" className="text-destructive text-sm">
          {error}
        </p>
      )}
      <div className="flex gap-2">
        <Button type="submit" disabled={busy}>
          Sınavı bitir
        </Button>
        <Button type="button" variant="ghost" onClick={onClose}>
          Sonra devam et
        </Button>
      </div>
    </form>
  );
}
