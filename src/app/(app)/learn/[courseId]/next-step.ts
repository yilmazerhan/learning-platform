/** What to offer the learner when a lesson's video has ended. */

interface StepSection {
  id: string;
  title: string;
  state: string;
  quiz: unknown | null;
  lessons: { id: string; title: string }[];
}

export interface NextSection {
  title: string;
  firstLessonId: string;
}

export type NextStep =
  | { kind: "nextLesson"; lesson: { id: string; title: string } }
  | { kind: "quizOpen"; sectionId: string; nextSection: NextSection | null }
  | { kind: "quizPassed"; nextSection: NextSection | null }
  | { kind: "quizRewatch"; firstLessonId: string }
  | { kind: "quizLocked"; nextSection: NextSection | null }
  | { kind: "nextSection"; nextSection: NextSection }
  | { kind: "courseEnd" };

export function nextStep(
  sections: StepSection[],
  lessonId: string,
): NextStep | null {
  const si = sections.findIndex((s) =>
    s.lessons.some((l) => l.id === lessonId),
  );
  const section = sections[si];
  if (!section) return null;

  const li = section.lessons.findIndex((l) => l.id === lessonId);
  const nextLesson = section.lessons[li + 1];
  if (nextLesson) return { kind: "nextLesson", lesson: nextLesson };

  // The last lesson of its section.
  const following = sections[si + 1];
  const nextSection: NextSection | null = following?.lessons[0]
    ? { title: following.title, firstLessonId: following.lessons[0].id }
    : null;

  if (!section.quiz)
    return nextSection
      ? { kind: "nextSection", nextSection }
      : { kind: "courseEnd" };
  switch (section.state) {
    case "OPEN":
      return { kind: "quizOpen", sectionId: section.id, nextSection };
    case "PASSED":
      return { kind: "quizPassed", nextSection };
    case "REWATCH":
      return { kind: "quizRewatch", firstLessonId: section.lessons[0].id };
    default:
      return { kind: "quizLocked", nextSection };
  }
}
