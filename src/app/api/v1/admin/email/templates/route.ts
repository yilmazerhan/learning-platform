import { listEmailTemplates } from "@/modules/administration";
import { protectedHandler } from "@/server/http/handler";

export const GET = protectedHandler(
  { permission: "SETTINGS_EDIT" },
  async () => {
    const templates = await listEmailTemplates();
    return { data: templates };
  },
);
