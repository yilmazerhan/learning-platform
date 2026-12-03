/** `npm run audit:verify` — exits 1 and names the first broken row if the audit chain was tampered with. */
import { prisma } from "@/server/db";
import { verifyAuditChain } from "@/modules/audit";

(async () => {
  const r = await verifyAuditChain();
  if (r.ok) {
    console.log(
      `Audit chain intact: ${r.rows} rows. Head hash: ${r.headHash ?? "-"}`,
    );
  } else {
    console.error(
      `Audit chain BROKEN at seq ${r.brokenAt?.seq} (row id ${r.brokenAt?.id}): ${r.brokenAt?.reason}`,
    );
    process.exitCode = 1;
  }
  await prisma.$disconnect();
})();
