import { z } from "zod";
import { protectedHandler } from "@/server/http/handler";
import {
  assignCourse,
  assignSchema,
  listAssignments,
  type AssignInput,
} from "@/modules/enrollment";

const query = z.object({
  status: z.enum(["ACTIVE", "COMPLETED", "CANCELLED"]).optional(),
  courseId: z.string().uuid().optional(),
  overdue: z.enum(["true"]).optional(),
});

export const GET = protectedHandler(
  { permission: "ENROLLMENT_ASSIGN" },
  async ({ authz, request }) => {
    const parsed = query.safeParse(
      Object.fromEntries(request.nextUrl.searchParams),
    );
    const q = parsed.success ? parsed.data : {};
    return {
      data: await listAssignments(authz, {
        status: q.status,
        courseId: q.courseId,
        overdue: q.overdue === "true",
      }),
    };
  },
);

/** Assigns a course to people and groups, optionally with a due date. */
export const POST = protectedHandler<AssignInput, undefined>(
  { schema: assignSchema, permission: "ENROLLMENT_ASSIGN" },
  async ({ authz, input }) => ({
    data: await assignCourse(authz, input),
    status: 201,
  }),
);
