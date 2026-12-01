import { protectedHandler } from "@/server/http/handler";
import {
  addSection,
  sectionSchema,
  type SectionInput,
} from "@/modules/catalog";

export const POST = protectedHandler<SectionInput, undefined>(
  { schema: sectionSchema, permission: "COURSE_EDIT" },
  async ({ authz, params, input }) => ({
    data: await addSection(authz, params.id, input),
    status: 201,
  }),
);
