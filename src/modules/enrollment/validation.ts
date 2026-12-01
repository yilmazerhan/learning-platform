import { z } from "zod";

export const assignSchema = z
  .object({
    courseId: z.string().uuid(),
    userIds: z.array(z.string().uuid()).max(500).default([]),
    /** Each group is expanded to its members as they are at this moment. */
    groupIds: z.array(z.string().uuid()).max(50).default([]),
    /** ISO date-time; omit for no deadline (and so no reminders). */
    dueAt: z.string().datetime({ offset: true }).nullable().optional(),
  })
  .strict()
  .refine((v) => v.userIds.length + v.groupIds.length > 0, {
    message: "En az bir kişi veya grup seçin.",
    path: ["userIds"],
  });
export type AssignInput = z.infer<typeof assignSchema>;

export const cancelSchema = z
  .object({ reason: z.string().trim().max(500).optional() })
  .strict();
export type CancelInput = z.infer<typeof cancelSchema>;
