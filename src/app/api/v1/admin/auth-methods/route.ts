import { z } from "zod";
import { protectedHandler } from "@/server/http/handler";
import { getAuthMethodsForAdmin, setAuthMethod } from "@/modules/auth/methods";

const schema = z
  .object({
    method: z.enum(["LOCAL", "LDAP", "SAML"]),
    enabled: z.boolean(),
  })
  .strict();

export const GET = protectedHandler(
  { permission: "DIRECTORY_VIEW" },
  async () => ({ data: await getAuthMethodsForAdmin() }),
);

export const PUT = protectedHandler<z.infer<typeof schema>, undefined>(
  { schema, permission: "DIRECTORY_EDIT" },
  async ({ input, user }) => ({
    data: await setAuthMethod(input.method, input.enabled, user.id),
  }),
);
