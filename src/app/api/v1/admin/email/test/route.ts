import { protectedHandler } from "@/server/http/handler";
import { localizeForRequest } from "@/server/http/locale";
import {
  sendSmtpTest,
  smtpTestSchema,
  SmtpTestError,
  type SmtpTestInput,
} from "@/modules/email";
import { getPlatformName } from "@/modules/branding";
import { writeAudit } from "@/modules/audit";

/**
 * Sends one message synchronously through the given (or stored) settings and
 * reports success or a readable reason. Runs in the request on purpose: the
 * administrator is waiting for the answer.
 */
export const POST = protectedHandler<SmtpTestInput, undefined>(
  { schema: smtpTestSchema, permission: "SETTINGS_EDIT" },
  async ({ input, user }) => {
    try {
      await sendSmtpTest(input, await getPlatformName());
    } catch (error) {
      if (error instanceof SmtpTestError) {
        return {
          data: {
            success: false,
            message: await localizeForRequest(error.message),
          },
        };
      }
      throw error;
    }
    await writeAudit({
      actorId: user.id,
      action: "SMTP_TEST_SENT",
      entityType: "SmtpSettings",
      entityId: "1",
      metadata: { to: input.to },
    });
    return {
      data: {
        success: true,
        message: await localizeForRequest("Test e-postası gönderildi."),
      },
    };
  },
);
