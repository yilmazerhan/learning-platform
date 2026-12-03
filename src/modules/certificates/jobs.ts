import { registerJobHandler } from "@/jobs/queue";
import { issueCertificate, reconcileCertificates } from "./service";

// A job with an enrollment renders that certificate; the scheduled one, with
// no payload, re-queues certificates whose job died.
registerJobHandler("CERTIFICATE_RENDER", async (payload) => {
  const { enrollmentId } = (payload ?? {}) as { enrollmentId?: string };
  if (enrollmentId) await issueCertificate(enrollmentId);
  else await reconcileCertificates();
});
