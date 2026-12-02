import { protectedHandler } from "@/server/http/handler";
import {
  receiveLogoUpload,
  removeFavicon,
  setFavicon,
} from "@/modules/branding";

/** `multipart/form-data` with one image file: PNG, JPEG, WebP or ICO. */
export const PUT = protectedHandler(
  { permission: "SETTINGS_EDIT" },
  async ({ request, user }) => {
    const file = await receiveLogoUpload(
      request.body,
      request.headers.get("content-type") ?? "",
      {
        maxBytes: 2 * 1024 * 1024,
        tooLargeMessage: "Favicon dosyası en fazla 2 MB olabilir.",
      },
    );
    return { data: await setFavicon(file, user.id) };
  },
);

export const DELETE = protectedHandler(
  { permission: "SETTINGS_EDIT" },
  async ({ user }) => {
    await removeFavicon(user.id);
    return { data: { success: true } };
  },
);
