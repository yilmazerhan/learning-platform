import { protectedHandler } from "@/server/http/handler";
import {
  defaultAttemptsSchema,
  getQuizSettings,
  updateQuizSettings,
  type DefaultAttemptsInput,
} from "@/modules/assessments";

export const GET = protectedHandler(
  { permission: "SETTINGS_VIEW" },
  async ({ authz }) => ({ data: await getQuizSettings(authz) }),
);

export const PUT = protectedHandler<DefaultAttemptsInput, undefined>(
  { schema: defaultAttemptsSchema, permission: "SETTINGS_EDIT" },
  async ({ authz, input }) => ({
    data: await updateQuizSettings(authz, input),
  }),
);
