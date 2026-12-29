import { z } from "zod";
import { NotFoundError, protectedHandler } from "@/server/http/handler";
import {
  deleteCategory,
  updateCategory,
  updateCategorySchema,
  type UpdateCategoryInput,
} from "@/modules/catalog";

function idOf(params: Record<string, string>): string {
  const id = params.id;
  if (!z.string().uuid().safeParse(id).success) throw new NotFoundError();
  return id;
}

/** Renames or reorders a category. Needs COURSE_MANAGE_ALL. */
export const PATCH = protectedHandler<UpdateCategoryInput, undefined>(
  { schema: updateCategorySchema, permission: "COURSE_MANAGE_ALL" },
  async ({ authz, input, params }) => ({
    data: await updateCategory(authz, idOf(params), input),
  }),
);

/** Only a category without courses can be deleted. Needs COURSE_MANAGE_ALL. */
export const DELETE = protectedHandler(
  { permission: "COURSE_MANAGE_ALL" },
  async ({ authz, params }) => {
    await deleteCategory(authz, idOf(params));
    return { data: { success: true } };
  },
);
