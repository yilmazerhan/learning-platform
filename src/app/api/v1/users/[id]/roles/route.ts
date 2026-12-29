import { assignRole, assignRoleSchema } from "@/modules/administration";
import { protectedHandler } from "@/server/http/handler";

/** Granting roles is privileged: ROLE_EDIT, and only roles the caller holds (assertCanGrantRoles). */
export const POST = protectedHandler<
  ReturnType<typeof assignRoleSchema.parse>,
  undefined
>(
  { schema: assignRoleSchema, permission: "ROLE_EDIT" },
  async ({ params, input, user }) => {
    const updated = await assignRole(params.id, input.roleKey, user.id);
    return { data: updated, status: 201 };
  },
);
