import { protectedHandler } from "@/server/http/handler";
import {
  getFaviconInfo,
  getLogoInfo,
  getPlatformName,
  platformNameSchema,
  updatePlatformName,
  type PlatformNameInput,
} from "@/modules/branding";

/** Platform name and logo summary — Administration -> Ayarlar -> Genel/Logo. */
export const GET = protectedHandler(
  { permission: "SETTINGS_VIEW" },
  async () => {
    const [name, logo, favicon] = await Promise.all([
      getPlatformName(),
      getLogoInfo(),
      getFaviconInfo(),
    ]);
    return { data: { name, logo, favicon } };
  },
);

export const PUT = protectedHandler<PlatformNameInput, undefined>(
  { schema: platformNameSchema, permission: "SETTINGS_EDIT" },
  async ({ input, user }) => {
    const name = await updatePlatformName(input.name, user.id);
    return { data: { name } };
  },
);
