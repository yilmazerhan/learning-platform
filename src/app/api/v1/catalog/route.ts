import { z } from "zod";
import { protectedHandler } from "@/server/http/handler";
import { loadAuthorizedUser } from "@/modules/authorization";
import { listCatalog } from "@/modules/catalog";

const query = z.object({
  q: z.string().max(200).optional(),
  categoryId: z.string().uuid().optional(),
  level: z.enum(["BEGINNER", "INTERMEDIATE", "ADVANCED"]).optional(),
});

/** Live courses this person may see; `?q=` searches in Turkish. */
export const GET = protectedHandler({}, async ({ user, request }) => {
  const params = Object.fromEntries(request.nextUrl.searchParams);
  const parsed = query.safeParse(params);
  const filter = parsed.success ? parsed.data : {};
  return { data: await listCatalog(await loadAuthorizedUser(user.id), filter) };
});
