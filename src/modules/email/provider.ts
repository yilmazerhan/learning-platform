/**
 * `SMTPEmailProvider` — delivery happens in the worker, never in the
 * request path. The transport is built from the database SMTP settings and
 * rebuilt whenever they change (cheap: the settings row is read per send).
 */
import { buildTransport, loadSmtpConnection } from "./smtp-settings";

export interface EmailMessage {
  to: string;
  cc?: string;
  subject: string;
  html?: string;
  text?: string;
}

export interface EmailProvider {
  send(message: EmailMessage): Promise<void>;
}

export const smtpEmailProvider: EmailProvider = {
  async send(message) {
    const conn = await loadSmtpConnection();
    const transport = buildTransport(conn);
    try {
      await transport.sendMail({
        from: conn.fromAddress,
        replyTo: conn.replyTo ?? undefined,
        to: message.to,
        cc: message.cc,
        subject: message.subject,
        html: message.html,
        text: message.text,
      });
    } finally {
      transport.close();
    }
  },
};
