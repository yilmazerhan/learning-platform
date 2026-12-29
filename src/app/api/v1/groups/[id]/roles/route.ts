import { z } from "zod";
import { protectedHandler } from "@/server/http/handler";
import { setGroupRoles } from "@/modules/administration";

const schema = z
  .object({ roleKeys: z.array(z.string().min(1).max(100)).max(50) })
  .strict();

/** Granting roles is privileged: it needs ROLE_EDIT, not just GROUP_EDIT. */
export const PUT = protectedHandler<z.infer<typeof schema>, undefined>(
  { schema, permission: "ROLE_EDIT" },
  async ({ params, input, user }) => ({
    data: await setGroupRoles(params.id, input.roleKeys, user.id),
  }),
);
