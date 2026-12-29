"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useFormatter, useTranslations } from "next-intl";
import { CheckCircle2, Circle, Lock, LockOpen } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { PageHeader } from "@/components/app/page-header";
import { Button } from "@/components/ui/button";
import { VideoPlayer } from "@/components/app/video-player";
import { CSRF_COOKIE_NAME, getCsrfToken, getJson } from "@/lib/api-client";
import { formatDuration } from "@/lib/format";
import type { AttemptResultDto } from "@/modules/assessments";
import { QuizPanel } from "./quiz-panel";
import { nextStep, type NextStep } from "./next-step";
import type {
  LearningDto,
  LearningLessonDto,
  WatchResultDto,
} from "@/modules/progress";

export function LearnView({
  initial,
  initialLessonId,
  watermark,
}: {
  initial: LearningDto;
  initialLessonId: string | null;
  watermark: string;
}) {
  const t = useTranslations("learn");
  const tf = useTranslations("format");
  const formatter = useFormatter();
  const [view, setView] = useState(initial);
  const lessons = view.sections.flatMap((s) => s.lessons);
  const [selectedId, setSelectedId] = useState(
    lessons.find((l) => l.id === initialLessonId)?.id ??
      initial.continueLessonId,
  );
  const [announcement, setAnnouncement] = useState("");
  // The lesson whose video just ended, and the one whose end the server has already judged.
  const [endedId, setEndedId] = useState<string | null>(null);
  const [judgedId, setJudgedId] = useState<string | null>(null);
  const endPanel = useRef<HTMLDivElement>(null);
  const [quizSectionId, setQuizSectionId] = useState<string | null>(null);
  const sessions = useRef(new Map<string, string>());
  const selected = lessons.find((l) => l.id === selectedId) ?? null;
  const quizSection = view.sections.find((s) => s.id === quizSectionId) ?? null;
  const lastResult = useRef<AttemptResultDto | undefined>(undefined);

  /** Moving to another lesson clears the "video ended" state of the previous one. */
  function selectLesson(id: string) {
    setEndedId(null);
    setJudgedId(null);
    setSelectedId(id);
  }

  useEffect(() => {
    if (endedId && endedId === selectedId) endPanel.current?.focus();
  }, [endedId, selectedId]);

  async function reload() {
    setView(
      await getJson<LearningDto>(`/api/v1/courses/${view.course.id}/learning`),
    );
  }

  function leaveQuiz(result?: AttemptResultDto) {
    const sectionId = quizSectionId;
    setQuizSectionId(null);
    // After running out of attempts, send the learner to the section's first lesson.
    if (result?.rewatchRequired && sectionId) {
      const first = view.sections.find((s) => s.id === sectionId)?.lessons[0];
      if (first) selectLesson(first.id);
    }
  }

  /** Sends the player's report; applies the server's verdict to the screen. */
  const report = useCallback(
    (lesson: LearningLessonDto) =>
      async (r: {
        intervals: [number, number][];
        position: number;
        ended: boolean;
      }) => {
        const token = getCsrfToken(CSRF_COOKIE_NAME);
        const res = await fetch(`/api/v1/lessons/${lesson.id}/progress`, {
          method: "POST",
          credentials: "same-origin",
          // The page may be closing; keepalive lets the last report still leave.
          keepalive: true,
          headers: {
            "Content-Type": "application/json",
            ...(token ? { "X-CSRF-Token": token } : {}),
          },
          body: JSON.stringify({
            sessionId: sessions.current.get(lesson.id),
            intervals: r.intervals.map(([start, end]) => ({ start, end })),
            position: r.position,
            ended: r.ended,
          }),
        });
        if (!res.ok) throw new Error("report failed");
        const result = ((await res.json()) as { data: WatchResultDto }).data;
        if (r.ended) sessions.current.delete(lesson.id);
        else sessions.current.set(lesson.id, result.sessionId);
        setView((v) => ({
          ...v,
          progressPercent: result.courseProgressPercent,
          sections: v.sections.map((s) => ({
            ...s,
            state: s.lessons.some((l) => l.id === lesson.id)
              ? result.sectionState
              : s.state,
            lessons: s.lessons.map((l) =>
              l.id === lesson.id
                ? { ...l, percent: result.percent, completed: result.completed }
                : l,
            ),
          })),
        }));
        if (r.ended) setJudgedId(lesson.id);
        if (result.completed && !lesson.completed)
          setAnnouncement(t("lessonCompleted", { title: lesson.title }));
        if (result.sectionUnlocked) setAnnouncement(t("quizUnlocked"));
      },
    [t],
  );

  return (
    <div>
      <PageHeader
        title={view.course.title}
        breadcrumbs={[
          { label: t("home"), href: "/dashboard" },
          { label: view.course.title },
        ]}
      />
      <div className="mb-4 flex flex-wrap items-center gap-3 text-sm">
        <progress
          className="h-2 w-48"
          value={view.progressPercent}
          max={100}
          aria-label={t("courseProgress")}
        />
        <span>{t("progressDone", { percent: view.progressPercent })}</span>
        {view.enrollment.dueAt && (
          <span className="text-muted-foreground">
            {t("dueDate", {
              date: formatter.dateTime(new Date(view.enrollment.dueAt), {
                dateStyle: "long",
              }),
            })}
          </span>
        )}
      </div>
      {view.enrollment.status === "COMPLETED" && (
        <p className="mb-4 text-sm">
          {t("courseCompleted")}{" "}
          <Link href="/certificates" className="underline">
            {t("yourCertificate")}
          </Link>
        </p>
      )}
      <p role="status" aria-live="polite" className="sr-only">
        {announcement}
      </p>

      <div className="grid gap-6 lg:grid-cols-[320px_minmax(0,1fr)]">
        <nav aria-label={t("curriculum")} className="space-y-4">
          {view.sections.map((s, i) => (
            <section
              key={s.id}
              aria-labelledby={`sec-${s.id}`}
              className="rounded-lg border"
            >
              <h2
                id={`sec-${s.id}`}
                className="bg-muted/40 px-3 py-2 text-sm font-medium"
              >
                {t("sectionTitle", { number: i + 1, title: s.title })}
              </h2>
              <ul className="divide-y">
                {s.lessons.map((l) => (
                  <li key={l.id}>
                    <button
                      type="button"
                      aria-current={l.id === selectedId ? "true" : undefined}
                      onClick={() => selectLesson(l.id)}
                      className={`hover:bg-muted flex w-full items-start gap-2 px-3 py-2 text-left text-sm ${
                        l.id === selectedId ? "bg-muted font-medium" : ""
                      }`}
                    >
                      {l.completed ? (
                        <CheckCircle2
                          className="text-success mt-0.5 size-4 shrink-0"
                          aria-label={t("lessonDone")}
                        />
                      ) : (
                        <Circle
                          className="text-muted-foreground mt-0.5 size-4 shrink-0"
                          aria-hidden
                        />
                      )}
                      <span className="flex-1">
                        {l.title}
                        <span className="text-muted-foreground block text-xs">
                          {l.durationSec !== null
                            ? formatDuration(l.durationSec, tf)
                            : ""}
                          {!l.completed && l.percent > 0
                            ? ` · %${l.percent}`
                            : ""}
                        </span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
              <div className="flex flex-wrap items-center gap-2 border-t px-3 py-2 text-xs">
                {s.state === "LOCKED" ? (
                  <Lock className="size-3.5" aria-hidden />
                ) : (
                  <LockOpen className="size-3.5" aria-hidden />
                )}
                <Badge
                  variant={
                    !s.quiz
                      ? "outline"
                      : s.state === "OPEN"
                        ? "info"
                        : s.state === "PASSED"
                          ? "success"
                          : s.state === "REWATCH"
                            ? "warning"
                            : "outline"
                  }
                >
                  {s.quiz ? t(`state.${s.state}`) : t("noQuiz")}
                </Badge>
                {s.quiz && s.state === "OPEN" && (
                  <Button
                    size="sm"
                    onClick={() => setQuizSectionId(s.id)}
                    aria-label={t("takeQuizAria", { title: s.title })}
                  >
                    {s.quiz.openAttemptId
                      ? t("resumeQuiz", { left: s.quiz.attemptsLeft })
                      : t("takeQuiz", { left: s.quiz.attemptsLeft })}
                  </Button>
                )}
                {s.quiz &&
                  s.state === "PASSED" &&
                  s.quiz.lastScore !== null && (
                    <span className="text-muted-foreground">
                      {t("score", { score: s.quiz.lastScore })}
                    </span>
                  )}
                {s.quiz && s.state === "REWATCH" && (
                  <span className="text-muted-foreground">
                    {t("outOfAttempts")}
                  </span>
                )}
              </div>
            </section>
          ))}
        </nav>

        <div className="min-w-0 space-y-4">
          {quizSection?.quiz ? (
            <QuizPanel
              key={quizSection.quiz.quizId}
              quizId={quizSection.quiz.quizId}
              sectionTitle={quizSection.title}
              onDone={(r) => {
                lastResult.current = r;
                void reload();
                if (r.passed) setAnnouncement(t("quizPassed"));
              }}
              onClose={() => {
                const last = lastResult.current;
                lastResult.current = undefined;
                void reload();
                leaveQuiz(last);
              }}
            />
          ) : selected?.videoId ? (
            <>
              <h2 className="text-lg font-semibold">{selected.title}</h2>
              <VideoPlayer
                key={selected.id}
                videoId={selected.videoId}
                title={selected.title}
                watermark={watermark}
                maxRate={view.maxRate}
                subtitles={selected.subtitles}
                startAt={selected.startAt}
                furthestAt={selected.furthest}
                signalIntervalSec={view.signalIntervalSec}
                onSignal={report(selected)}
                onEnded={() => {
                  setEndedId(selected.id);
                  setAnnouncement(t("lessonEnded"));
                }}
              />
              {endedId === selected.id && (
                <div
                  ref={endPanel}
                  tabIndex={-1}
                  role="region"
                  aria-labelledby="lesson-end"
                  className="bg-muted/40 space-y-3 rounded-lg border p-4 outline-none"
                >
                  <p
                    id="lesson-end"
                    className="flex items-center gap-2 font-semibold"
                  >
                    <CheckCircle2
                      className="text-success size-5 shrink-0"
                      aria-hidden
                    />
                    {t("lessonEnded")}
                  </p>
                  {judgedId === selected.id && !selected.completed && (
                    <p className="text-sm">{t("notCompletedHint")}</p>
                  )}
                  <EndActions
                    step={nextStep(view.sections, selected.id)}
                    onLesson={selectLesson}
                    onQuiz={setQuizSectionId}
                  />
                </div>
              )}
              {selected.description && (
                <p className="text-muted-foreground text-sm whitespace-pre-line">
                  {selected.description}
                </p>
              )}
            </>
          ) : (
            <p className="text-muted-foreground text-sm">{t("noVideo")}</p>
          )}

          <section
            aria-labelledby="overview"
            className="space-y-2 rounded-lg border p-4"
          >
            <h2 id="overview" className="text-lg font-semibold">
              {t("overview")}
            </h2>
            {view.course.description && (
              <p className="text-muted-foreground text-sm whitespace-pre-line">
                {view.course.description}
              </p>
            )}
            {view.course.outcomes.length > 0 && (
              <ul className="grid gap-1 sm:grid-cols-2">
                {view.course.outcomes.map((o) => (
                  <li key={o} className="text-sm">
                    ✓ {o}
                  </li>
                ))}
              </ul>
            )}
            <p className="text-muted-foreground text-xs">
              {t("passRate", { rate: view.course.passRate })} ·{" "}
              <Link href={`/catalog/${view.course.id}`} className="underline">
                {t("coursePage")}
              </Link>
            </p>
          </section>
        </div>
      </div>
    </div>
  );
}

/** The buttons under "the lesson video has ended". */
function EndActions({
  step,
  onLesson,
  onQuiz,
}: {
  step: NextStep | null;
  onLesson: (lessonId: string) => void;
  onQuiz: (sectionId: string) => void;
}) {
  const t = useTranslations("learn");
  if (!step) return null;
  const toNextSection = (
    next: { title: string; firstLessonId: string } | null,
    primary: boolean,
  ) =>
    next ? (
      <Button
        variant={primary ? "default" : "outline"}
        onClick={() => onLesson(next.firstLessonId)}
      >
        {t("nextSection", { title: next.title })}
      </Button>
    ) : null;

  switch (step.kind) {
    case "nextLesson":
      return (
        <Button onClick={() => onLesson(step.lesson.id)}>
          {t("nextLesson", { title: step.lesson.title })}
        </Button>
      );
    case "nextSection":
      return toNextSection(step.nextSection, true);
    case "courseEnd":
      return <p className="text-sm">{t("courseEndReached")}</p>;
    case "quizOpen":
      return (
        <div className="space-y-2">
          <p className="text-sm">{t("sectionQuizOpen")}</p>
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => onQuiz(step.sectionId)}>
              {t("startSectionQuiz")}
            </Button>
            {toNextSection(step.nextSection, false)}
          </div>
        </div>
      );
    case "quizPassed":
      return (
        <div className="space-y-2">
          <p className="text-sm">{t("sectionQuizPassed")}</p>
          {toNextSection(step.nextSection, true)}
        </div>
      );
    case "quizRewatch":
      return (
        <div className="space-y-2">
          <p className="text-sm">{t("sectionQuizRewatch")}</p>
          <Button onClick={() => onLesson(step.firstLessonId)}>
            {t("rewatchSection")}
          </Button>
        </div>
      );
    case "quizLocked":
      return (
        <div className="space-y-2">
          <p className="text-sm">{t("sectionQuizLocked")}</p>
          {toNextSection(step.nextSection, false)}
        </div>
      );
  }
}
