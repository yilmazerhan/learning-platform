/**
 * `EMAIL_SEND` job handler — the delivery half of `EmailService`
 * (ARCHITECTURE.md §8). Everything needed to send already lives in the
 * job's own payload (rendered at enqueue time), so this only ever
 * delivers and records the outcome on the matching `EmailLog` row —
 * never re-renders, never re-reads the template. The body is stored
 * encrypted and removed after delivery.
 */
import { prisma } from "@/server/db";
import { registerJobHandler } from "@/jobs/queue";
import { decryptSecret } from "@/server/secrets";
import { smtpEmailProvider } from "./provider";
import type { EmailSendJobPayload } from "./types";

function isEmailSendPayload(value: unknown): value is EmailSendJobPayload {
  return (
    !!value &&
    typeof value === "object" &&
    typeof (value as EmailSendJobPayload).emailLogId === "string" &&
    typeof (value as EmailSendJobPayload).to === "string" &&
    typeof (value as EmailSendJobPayload).subject === "string"
  );
}

/** The message body: decrypted from `bodyEnc`, or read as-is from a job queued before bodies were encrypted. */
function readBody(payload: EmailSendJobPayload): {
  html?: string;
  text?: string;
} {
  if (!payload.bodyEnc) return { html: payload.html, text: payload.text };
  const parsed: unknown = JSON.parse(decryptSecret(payload.bodyEnc));
  const body: { html?: string; text?: string } = {};
  if (parsed && typeof parsed === "object") {
    if ("html" in parsed && typeof parsed.html === "string")
      body.html = parsed.html;
    if ("text" in parsed && typeof parsed.text === "string")
      body.text = parsed.text;
  }
  return body;
}

registerJobHandler("EMAIL_SEND", async (payload, ctx) => {
  if (!isEmailSendPayload(payload)) {
    throw new Error("EMAIL_SEND payload missing emailLogId/to/subject.");
  }
  const logId = BigInt(payload.emailLogId);

  try {
    const body = readBody(payload);
    await smtpEmailProvider.send({
      to: payload.to,
      cc: payload.cc,
      subject: payload.subject,
      html: body.html,
      text: body.text,
    });
    await prisma.emailLog.update({
      where: { id: logId },
      data: { status: "SENT", sentAt: new Date(), attempts: { increment: 1 } },
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await prisma.emailLog.update({
      where: { id: logId },
      data: {
        status: "FAILED",
        lastError: message,
        attempts: { increment: 1 },
      },
    });
    // Re-throw so the queue's own backoff/retry (queue.ts) handles requeueing.
    throw err;
  }

  // Delivered: nothing needs the body any more, so it leaves the table.
  await prisma.backgroundJob
    .update({
      where: { id: ctx.jobId },
      data: { payload: { emailLogId: payload.emailLogId, sent: true } },
    })
    .catch(() => undefined);
});
