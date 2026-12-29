/**
 * The system must always keep at least one active person who can manage
 * roles. Callers lock first, make their change inside the same transaction,
 * then check: a refusal rolls the change back, and two concurrent changes
 * cannot each take away "the other" last holder.
 */
import type { Prisma } from "@/generated/prisma/client";
import { ConflictError } from "@/server/http/handler";
import {
  countActiveRoleEditHolders,
  lockRoleEditHolders,
} from "@/modules/authorization";

export const lockRoleEditGuard = lockRoleEditHolders;

export async function assertRoleEditHolderRemains(
  tx: Prisma.TransactionClient,
): Promise<void> {
  if ((await countActiveRoleEditHolders(tx)) === 0) {
    throw new ConflictError(
      "Bu değişiklik, rolleri yönetebilen son etkin kullanıcıyı ortadan kaldıracağı için yapılamaz.",
    );
  }
}
