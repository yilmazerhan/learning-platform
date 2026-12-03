import { protectedHandler } from "@/server/http/handler";
import { jsonError } from "@/server/http/envelope";
import { localizeForRequest } from "@/server/http/locale";
import {
  sendSmtpTest,
  smtpTestSchema,
  SmtpPasswordRequiredError,
  SmtpTestError,
  type SmtpTestInput,
  type SmtpTestTarget,
} from "@/modules/email";
import { getPlatformName } from "@/modules/branding";
import { writeAudit } from "@/modules/audit";

/**
 * Sends one message synchronously through the given (or stored) settings and
 * reports success or a readable reason. Runs in the request on purpose: the
 * administrator is waiting for the answer. Every attempt is audited with the
 * server it went to (never a secret).
 */
export const POST = protectedHandler<SmtpTestInput, undefined>(
  { schema: smtpTestSchema, permission: "SETTINGS_EDIT" },
  async ({ input, user }) => {
    const audit = (target: SmtpTestTarget | undefined, success: boolean) =>
      writeAudit({
        actorId: user.id,
        action: "SMTP_TEST_SENT",
        entityType: "SmtpSettings",
        entityId: "1",
        metadata: {
          to: input.to,
          success,
          host: target?.host ?? input.settings?.host,
          port: target?.port ?? input.settings?.port,
          security: target?.security ?? input.settings?.security,
          username: target?.username ?? input.settings?.username,
          storedPasswordUsed: target?.storedPasswordUsed ?? false,
        },
      });

    let target: SmtpTestTarget;
    try {
      target = await sendSmtpTest(input, await getPlatformName());
    } catch (error) {
      if (error instanceof SmtpPasswordRequiredError) {
        await audit(undefined, false);
        return {
          raw: await jsonError(
            422,
            "VALIDATION_FAILED",
            "Some fields need attention.",
            [{ field: "settings.password", message: error.message }],
          ),
        };
      }
      if (error instanceof SmtpTestError) {
        await audit(error.target, false);
        return {
          data: {
            success: false,
            message: await localizeForRequest(error.message),
          },
        };
      }
      throw error;
    }
    await audit(target, true);
    return {
      data: {
        success: true,
        message: await localizeForRequest("Test e-postası gönderildi."),
      },
    };
  },
);
