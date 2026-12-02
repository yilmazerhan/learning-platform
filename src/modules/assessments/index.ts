/** Section gate, quizzes and attempts. Public surface of this module. */
export {
  eventForAttempt,
  nextSectionState,
  type SectionEvent,
  type SectionState,
} from "./state-machine";
export {
  applySectionEvent,
  completeEnrollmentIfDone,
  reconcileCompletions,
  type SectionTransition,
} from "./section";
export { deleteQuiz, getQuizForEditor, saveQuiz } from "./quiz";
export {
  getOpenAttempt,
  quizStatuses,
  startAttempt,
  submitAttempt,
} from "./attempts";
export {
  getDefaultMaxAttempts,
  getQuizSettings,
  updateQuizSettings,
} from "./settings";
export {
  defaultAttemptsSchema,
  type DefaultAttemptsInput,
  quizSchema,
  submitSchema,
  type QuizInput,
  type SubmitInput,
} from "./validation";
export type * from "./types";
