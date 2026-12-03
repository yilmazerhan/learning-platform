import { recordWatch } from "@/modules/progress";
import type { AuthorizedUser } from "@/modules/authorization";

const BASE = new Date("2031-06-01T10:00:00Z").getTime();
const at = (sec: number) => new Date(BASE + sec * 1000);

/** Plays a lesson from 0 to `to`, reporting every 15 s of (simulated) real time at normal speed. */
export async function watchTo(
  authz: AuthorizedUser,
  lessonId: string,
  to: number,
  startAt = 0,
) {
  const open = await recordWatch(
    authz,
    lessonId,
    { intervals: [] },
    at(startAt),
  );
  let last = open;
  for (let from = 0; from < to; from += 15) {
    const end = Math.min(to, from + 15);
    last = await recordWatch(
      authz,
      lessonId,
      {
        sessionId: open.sessionId,
        intervals: [{ start: from, end }],
        position: end,
      },
      at(startAt + end),
    );
  }
  return last;
}

/** Watches every lesson of the sections fully, one after another. */
let clock = 0;
export async function watchLessons(
  authz: AuthorizedUser,
  lessonIds: string[],
  duration = 100,
) {
  for (const id of lessonIds) {
    await watchTo(authz, id, duration, clock);
    clock += duration + 60;
  }
}
