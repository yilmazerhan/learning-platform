import { protectedHandler } from "@/server/http/handler";
import {
  getWorkflow,
  transitionSchema,
  transitionVersion,
  type TransitionBody,
} from "@/modules/catalog";

/** Where the version stands and what this user may do next. */
export const GET = protectedHandler(
  { permission: "COURSE_VIEW" },
  async ({ authz, params }) => ({ data: await getWorkflow(authz, params.id) }),
);

/** Submit, withdraw, approve, request changes or publish. The state machine decides; the service checks who. */
export const POST = protectedHandler<TransitionBody, undefined>(
  { schema: transitionSchema, permission: "COURSE_VIEW" },
  async ({ authz, params, input }) => ({
    data: await transitionVersion(authz, params.id, input),
  }),
);
