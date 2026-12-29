import { protectedHandler } from "@/server/http/handler";
import { receiveLogoUpload, removeLogo, setLogo } from "@/modules/branding";

/** `multipart/form-data` with one image file. PNG/JPEG/WebP only; re-encoded to PNG. */
export const PUT = protectedHandler(
  { permission: "SETTINGS_EDIT" },
  async ({ request, user }) => {
    const file = await receiveLogoUpload(
      request.body,
      request.headers.get("content-type") ?? "",
    );
    return { data: await setLogo(file, user.id) };
  },
);

export const DELETE = protectedHandler(
  { permission: "SETTINGS_EDIT" },
  async ({ user }) => {
    await removeLogo(user.id);
    return { data: { success: true } };
  },
);
