import { registerJobHandler } from "@/jobs/queue";
import { issueCertificate } from "./service";

registerJobHandler("CERTIFICATE_RENDER", async (payload) => {
  const { enrollmentId } = payload as { enrollmentId: string };
  await issueCertificate(enrollmentId);
});
