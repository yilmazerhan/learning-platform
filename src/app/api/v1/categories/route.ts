import { protectedHandler } from "@/server/http/handler";
import {
  categorySchema,
  createCategory,
  listCategories,
  type CategoryInput,
} from "@/modules/catalog";

/** Any signed-in user may list categories (the catalog filters by them). */
export const GET = protectedHandler({}, async () => ({
  data: await listCategories(),
}));

/** Creating one needs COURSE_MANAGE_ALL. */
export const POST = protectedHandler<CategoryInput, undefined>(
  { schema: categorySchema, permission: "COURSE_MANAGE_ALL" },
  async ({ authz, input }) => ({
    data: await createCategory(authz, input),
    status: 201,
  }),
);
