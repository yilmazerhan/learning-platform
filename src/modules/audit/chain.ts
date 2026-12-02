/**
 * Verifies the audit trail's hash chain. The hashes are computed by a database
 * trigger and re-computed here by the same SQL function, so a row edited or
 * removed behind the application's back shows up as the first broken link.
 * Truncating the newest rows cannot be seen from inside; keep the head hash
 * somewhere else (the SIEM) and compare.
 */
import { prisma } from "@/server/db";

export interface ChainVerification {
  ok: boolean;
  rows: number;
  /** The newest row's hash: record it elsewhere to notice truncation. */
  headHash: string | null;
  /** The first broken place, when `ok` is false. */
  brokenAt?: {
    seq: number;
    id: number;
    reason: "gap" | "previous-hash" | "hash";
  };
}

export async function verifyAuditChain(): Promise<ChainVerification> {
  const bad = await prisma.$queryRaw<
    { seq: bigint; id: bigint; reason: string }[]
  >`
    WITH c AS (
      SELECT seq, id, "prevHash", hash,
             lag(seq) OVER w AS pseq, lag(hash) OVER w AS phash,
             audit_compute_hash("prevHash", seq, id, "actorEmail", action, "entityType", "entityId",
                                host("ipAddress"), "userAgent", metadata, "createdAt") AS recomputed
      FROM "AuditLog" WINDOW w AS (ORDER BY seq)
    )
    SELECT seq, id,
           CASE WHEN (pseq IS NULL AND seq <> 1) OR (pseq IS NOT NULL AND seq <> pseq + 1) THEN 'gap'
                WHEN "prevHash" IS DISTINCT FROM phash THEN 'previous-hash'
                ELSE 'hash' END AS reason
    FROM c
    WHERE (pseq IS NULL AND seq <> 1) OR (pseq IS NOT NULL AND seq <> pseq + 1)
       OR "prevHash" IS DISTINCT FROM phash OR hash IS DISTINCT FROM recomputed
    ORDER BY seq LIMIT 1`;
  const head = await prisma.$queryRaw<{ n: bigint; hash: string | null }[]>`
    SELECT (SELECT count(*) FROM "AuditLog") AS n,
           (SELECT hash FROM "AuditLog" WHERE seq IS NOT NULL ORDER BY seq DESC LIMIT 1) AS hash`;
  const base = {
    rows: Number(head[0]?.n ?? 0),
    headHash: head[0]?.hash ?? null,
  };
  if (bad.length === 0) return { ok: true, ...base };
  return {
    ok: false,
    ...base,
    brokenAt: {
      seq: Number(bad[0].seq),
      id: Number(bad[0].id),
      reason: bad[0].reason as "gap" | "previous-hash" | "hash",
    },
  };
}
