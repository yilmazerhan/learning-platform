import { registerJobHandler } from "@/jobs/queue";
import { createLogger } from "@/server/logger";
import { sendDueReminders } from "./reminders";

const logger = createLogger("worker");

registerJobHandler("ASSIGNMENT_REMINDER", async () => {
  const sent = await sendDueReminders();
  logger.info({ sent }, "assignment reminders sent");
});
