import { z } from "zod";
import { NotFoundError, protectedHandler } from "@/server/http/handler";
import { cancelAssignment } from "@/modules/enrollment";

export const DELETE = protectedHandler(
  { permission: "ENROLLMENT_ASSIGN" },
  async ({ authz, params, request }) => {
    if (!z.string().uuid().safeParse(params.id).success)
      throw new NotFoundError();
    const reason = request.nextUrl.searchParams.get("reason") ?? undefined;
    return {
      data: await cancelAssignment(authz, params.id, reason?.slice(0, 500)),
    };
  },
);
