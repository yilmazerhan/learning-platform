import { z } from "zod";

const seconds = z.number().finite().min(0).max(86_400);

/**
 * What a player may send. Only played time ranges and a position: no user,
 * no score, no completion flag — those come from the session and the server.
 */
export const watchSignalSchema = z
  .object({
    sessionId: z.string().uuid().optional(),
    intervals: z
      .array(z.object({ start: seconds, end: seconds }).strict())
      .max(50),
    position: seconds.optional(),
    ended: z.boolean().optional(),
  })
  .strict();
export type WatchSignalInput = z.infer<typeof watchSignalSchema>;
