import { protectedHandler } from "@/server/http/handler";
import { receiveLogoUpload } from "@/modules/branding";
import {
  MAX_BACKGROUND_BYTES,
  getBackgroundInfo,
  removeBackground,
  setBackground,
} from "@/modules/certificates";

export const GET = protectedHandler(
  { permission: "SETTINGS_VIEW" },
  async () => ({ data: await getBackgroundInfo() }),
);

/** `multipart/form-data` with one PDF. Only the first page is kept. */
export const PUT = protectedHandler(
  { permission: "SETTINGS_EDIT" },
  async ({ request, user }) => {
    const file = await receiveLogoUpload(
      request.body,
      request.headers.get("content-type") ?? "",
      {
        maxBytes: MAX_BACKGROUND_BYTES,
        tooLargeMessage: "Şablon PDF'i en fazla 5 MB olabilir.",
      },
    );
    return { data: await setBackground(file, user.id) };
  },
);

export const DELETE = protectedHandler(
  { permission: "SETTINGS_EDIT" },
  async ({ user }) => {
    await removeBackground(user.id);
    return { data: { success: true } };
  },
);
