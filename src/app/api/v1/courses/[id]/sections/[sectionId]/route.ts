import { protectedHandler } from "@/server/http/handler";
import {
  deleteSection,
  renameSection,
  sectionSchema,
  type SectionInput,
} from "@/modules/catalog";

export const PATCH = protectedHandler<SectionInput, undefined>(
  { schema: sectionSchema, permission: "COURSE_EDIT" },
  async ({ authz, params, input }) => ({
    data: await renameSection(authz, params.id, params.sectionId, input),
  }),
);

export const DELETE = protectedHandler(
  { permission: "COURSE_EDIT" },
  async ({ authz, params }) => ({
    data: await deleteSection(authz, params.id, params.sectionId),
  }),
);
