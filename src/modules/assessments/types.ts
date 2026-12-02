import type { SectionState } from "./state-machine";

export interface QuizDefinitionDto {
  id: string;
  sectionId: string;
  passRate: number | null;
  maxAttempts: number | null;
  /** What actually applies: the override, else the course (pass mark) or system (attempts) default. */
  effectivePassRate: number;
  effectiveMaxAttempts: number;
  shuffleQuestions: boolean;
  shuffleChoices: boolean;
  questions: {
    key: string;
    kind: "SINGLE" | "MULTI" | "TRUE_FALSE";
    text: string;
    choices: { text: string; isCorrect: boolean }[];
  }[];
}

export interface AttemptQuestionDto {
  id: string;
  kind: "SINGLE" | "MULTI" | "TRUE_FALSE";
  text: string;
  /** Deliberately without correctness. */
  choices: { id: string; text: string }[];
}

export interface AttemptDto {
  id: string;
  quizId: string;
  attemptNo: number;
  maxAttempts: number;
  passRate: number;
  cycle: number;
  startedAt: string;
  questions: AttemptQuestionDto[];
}

export interface AttemptResultDto {
  attemptId: string;
  attemptNo: number;
  maxAttempts: number;
  attemptsLeft: number;
  scorePercent: number;
  passed: boolean;
  correctCount: number;
  total: number;
  passRate: number;
  /**
   * Right or wrong per question; the right answers themselves are shown only after passing.
   * `null` while the quiz is failed and attempts remain: only the score is shown then.
   */
  perQuestion: { questionId: string; correct: boolean }[] | null;
  correctAnswers: { questionId: string; choiceIds: string[] }[] | null;
  sectionState: SectionState;
  /** The attempts are used up: the section's videos must be watched again. */
  rewatchRequired: boolean;
  /** This pass finished the whole course. */
  courseCompleted: boolean;
}

export interface SectionQuizStatusDto {
  quizId: string;
  questionCount: number;
  passRate: number;
  maxAttempts: number;
  cycle: number;
  attemptsUsed: number;
  attemptsLeft: number;
  openAttemptId: string | null;
  lastScore: number | null;
}
