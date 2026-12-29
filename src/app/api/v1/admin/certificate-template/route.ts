import { protectedHandler } from "@/server/http/handler";
import {
  getTemplate,
  templateSchema,
  updateTemplate,
  type TemplateInput,
} from "@/modules/certificates";

export const GET = protectedHandler(
  { permission: "SETTINGS_VIEW" },
  async () => {
    const t = await getTemplate();
    return {
      data: {
        heading: t.heading,
        body: t.body,
        signerName: t.signerName,
        signerTitle: t.signerTitle,
      },
    };
  },
);

export const PUT = protectedHandler<TemplateInput, undefined>(
  { schema: templateSchema, permission: "SETTINGS_EDIT" },
  async ({ authz, input }) => {
    const t = await updateTemplate(authz, input);
    return {
      data: {
        heading: t.heading,
        body: t.body,
        signerName: t.signerName,
        signerTitle: t.signerTitle,
      },
    };
  },
);
