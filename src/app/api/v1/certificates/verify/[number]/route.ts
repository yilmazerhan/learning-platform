import { protectedHandler } from "@/server/http/handler";
import { verifyCertificate } from "@/modules/certificates";

/** Any signed-in person may check a certificate number. */
export const GET = protectedHandler({}, async ({ params }) => ({
  data: await verifyCertificate(params.number),
}));
