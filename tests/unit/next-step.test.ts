import { describe, expect, it } from "vitest";
import { nextStep } from "../../src/app/(app)/learn/[courseId]/next-step";

const lesson = (id: string) => ({ id, title: `Ders ${id}` });
const section = (
  id: string,
  lessons: string[],
  quiz: boolean,
  state = "LOCKED",
) => ({
  id,
  title: `Bölüm ${id}`,
  state,
  quiz: quiz ? {} : null,
  lessons: lessons.map(lesson),
});

describe("what follows a finished lesson video", () => {
  it("offers the next lesson of the same section", () => {
    const sections = [section("s1", ["a", "b"], true)];
    expect(nextStep(sections, "a")).toEqual({
      kind: "nextLesson",
      lesson: lesson("b"),
    });
  });

  it("opens the section quiz after its last lesson, when the quiz is open", () => {
    const sections = [
      section("s1", ["a", "b"], true, "OPEN"),
      section("s2", ["c"], false),
    ];
    expect(nextStep(sections, "b")).toEqual({
      kind: "quizOpen",
      sectionId: "s1",
      nextSection: { title: "Bölüm s2", firstLessonId: "c" },
    });
  });

  it("says the quiz is still locked while other lessons are unfinished", () => {
    expect(nextStep([section("s1", ["a"], true, "LOCKED")], "a")).toEqual({
      kind: "quizLocked",
      nextSection: null,
    });
  });

  it("moves on after a passed quiz, and sends the learner back after running out of attempts", () => {
    const passed = [
      section("s1", ["a"], true, "PASSED"),
      section("s2", ["b"], true),
    ];
    expect(nextStep(passed, "a")).toMatchObject({
      kind: "quizPassed",
      nextSection: { firstLessonId: "b" },
    });
    expect(nextStep([section("s1", ["a", "b"], true, "REWATCH")], "b")).toEqual(
      { kind: "quizRewatch", firstLessonId: "a" },
    );
  });

  it("goes to the next section when there is no quiz, and ends at the last lesson of the course", () => {
    const sections = [section("s1", ["a"], false), section("s2", ["b"], false)];
    expect(nextStep(sections, "a")).toEqual({
      kind: "nextSection",
      nextSection: { title: "Bölüm s2", firstLessonId: "b" },
    });
    expect(nextStep(sections, "b")).toEqual({ kind: "courseEnd" });
  });

  it("knows nothing about a lesson that is not in the course", () => {
    expect(nextStep([section("s1", ["a"], false)], "zzz")).toBeNull();
  });
});
