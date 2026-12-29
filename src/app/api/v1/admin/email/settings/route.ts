import { protectedHandler } from "@/server/http/handler";
import {
  getSmtpSettings,
  smtpSettingsSchema,
  updateSmtpSettings,
  type SmtpSettingsInput,
} from "@/modules/email";

/** The password is never returned; `hasPassword` says whether one is stored. */
export const GET = protectedHandler(
  { permission: "SETTINGS_VIEW" },
  async () => ({ data: await getSmtpSettings() }),
);

export const PUT = protectedHandler<SmtpSettingsInput, undefined>(
  { schema: smtpSettingsSchema, permission: "SETTINGS_EDIT" },
  async ({ input, user }) => ({
    data: await updateSmtpSettings(input, user.id),
  }),
);
