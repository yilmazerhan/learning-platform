import { z } from "zod";
import { jsonError } from "@/server/http/envelope";
import { protectedHandler } from "@/server/http/handler";
import {
  changePassword,
  InvalidCredentialsError,
  PasswordPolicyError,
} from "@/modules/auth/local";

const schema = z.object({
  currentPassword: z.string().min(1),
  newPassword: z.string().min(1),
});

/** Guessing the current password is guessing the account's password, so this is limited per person (5 a minute) like a sign-in. */
export const POST = protectedHandler<z.infer<typeof schema>, undefined>(
  {
    schema,
    rateLimit: { bucket: "password-change", max: 5, durable: true },
    allowPasswordChangePending: true,
  },
  async ({ session, user, input }) => {
    try {
      await changePassword({
        userId: user.id,
        currentPassword: input.currentPassword,
        newPassword: input.newPassword,
        keepSessionId: session.id,
      });
    } catch (err) {
      if (err instanceof InvalidCredentialsError) {
        return {
          raw: await jsonError(
            401,
            "UNAUTHENTICATED",
            "Current password is incorrect.",
          ),
        };
      }
      if (err instanceof PasswordPolicyError) {
        return {
          raw: await jsonError(
            422,
            "VALIDATION_FAILED",
            "Password does not meet policy.",
            err.violations.map((message) => ({
              field: "newPassword",
              message,
            })),
          ),
        };
      }
      throw err;
    }
    return { data: { changed: true } };
  },
);
