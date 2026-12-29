import { z } from "zod";
import { protectedHandler } from "@/server/http/handler";
import {
  applyGroupRoles,
  previewGroupRoleApplication,
} from "@/modules/administration";

const schema = z.object({ mode: z.enum(["REPLACE", "MISSING_ONLY"]) }).strict();

/** What applying the group's roles would touch (numbers for the confirmation dialog). */
export const GET = protectedHandler(
  { permission: "ROLE_EDIT" },
  async ({ params, user }) => ({
    data: await previewGroupRoleApplication(params.id, user.id),
  }),
);

/** Copies the group's roles onto its members as roles of their own. Privileged like granting a role: ROLE_EDIT. */
export const POST = protectedHandler<z.infer<typeof schema>, undefined>(
  { schema, permission: "ROLE_EDIT" },
  async ({ params, input, user }) => ({
    data: await applyGroupRoles(params.id, input.mode, user.id),
  }),
);
