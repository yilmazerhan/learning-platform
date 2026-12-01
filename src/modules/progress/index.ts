/** Watch tracking and the learning view. Public surface of this module. */
export { getLearning, progressPercents, recordWatch } from "./service";
export {
  acceptClaim,
  coveredLength,
  isComplete,
  mergeIntervals,
} from "./coverage";
export { watchSignalSchema, type WatchSignalInput } from "./validation";
export type * from "./types";
