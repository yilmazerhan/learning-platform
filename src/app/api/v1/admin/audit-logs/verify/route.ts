import { protectedHandler } from "@/server/http/handler";
import { verifyAuditChain } from "@/modules/audit";

/** Walks the whole chain; the answer names the first broken row, if any. */
export const GET = protectedHandler({ permission: "AUDIT_VIEW" }, async () => ({
  data: await verifyAuditChain(),
}));
