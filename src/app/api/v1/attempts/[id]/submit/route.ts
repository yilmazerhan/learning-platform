import { z } from "zod";
import { NotFoundError, protectedHandler } from "@/server/http/handler";
import { loadAuthorizedUser } from "@/modules/authorization";
import {
  submitAttempt,
  submitSchema,
  type SubmitInput,
} from "@/modules/assessments";

/**
 * Finishes an attempt with the chosen answers. The score and the pass are
 * computed here; the body has no field for either (unknown fields are refused).
 */
export const POST = protectedHandler<SubmitInput, undefined>(
  { schema: submitSchema, rateLimit: { bucket: "quiz", max: 20 } },
  async ({ user, params, input }) => {
    if (!z.string().uuid().safeParse(params.id).success)
      throw new NotFoundError();
    return {
      data: await submitAttempt(
        await loadAuthorizedUser(user.id),
        params.id,
        input,
      ),
    };
  },
);
