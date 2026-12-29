import { protectedHandler } from "@/server/http/handler";
import { listCertificates } from "@/modules/certificates";

/** The register: all certificates for an admin, those of one's own courses for an instructor. */
export const GET = protectedHandler(
  { permission: "COURSE_VIEW" },
  async ({ authz }) => ({
    data: await listCertificates(authz),
  }),
);
