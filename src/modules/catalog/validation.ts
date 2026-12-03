import { z } from "zod";

const title = z.string().trim().min(1, "Başlık boş olamaz.").max(200);

export const createCourseSchema = z
  .object({
    title,
    categoryId: z.string().uuid().nullable().optional(),
  })
  .strict();
export type CreateCourseInput = z.infer<typeof createCourseSchema>;

export const updateCourseSchema = z
  .object({ categoryId: z.string().uuid().nullable() })
  .strict();
export type UpdateCourseInput = z.infer<typeof updateCourseSchema>;

export const updateVersionSchema = z
  .object({
    title: title.optional(),
    description: z.string().max(20_000).optional(),
    outcomes: z.array(z.string().trim().min(1).max(300)).max(30).optional(),
    level: z.enum(["BEGINNER", "INTERMEDIATE", "ADVANCED"]).optional(),
    passRate: z.number().int().min(1).max(100).optional(),
    restricted: z.boolean().optional(),
    rules: z
      .array(
        z
          .object({
            kind: z.enum(["DEPARTMENT", "GROUP"]),
            targetId: z.string().uuid(),
          })
          .strict(),
      )
      .max(200)
      .optional(),
  })
  .strict();
export type UpdateVersionInput = z.infer<typeof updateVersionSchema>;

export const sectionSchema = z.object({ title }).strict();
export type SectionInput = z.infer<typeof sectionSchema>;

export const createLessonSchema = z
  .object({
    title,
    description: z.string().max(5_000).optional(),
  })
  .strict();
export type CreateLessonInput = z.infer<typeof createLessonSchema>;

export const updateLessonSchema = z
  .object({
    title: title.optional(),
    description: z.string().max(5_000).optional(),
  })
  .strict();
export type UpdateLessonInput = z.infer<typeof updateLessonSchema>;

/** The whole outline in its new order: sections, and the lessons in each. */
export const outlineSchema = z
  .object({
    sections: z
      .array(
        z
          .object({
            id: z.string().uuid(),
            lessonIds: z.array(z.string().uuid()),
          })
          .strict(),
      )
      .max(200),
  })
  .strict();
export type OutlineInput = z.infer<typeof outlineSchema>;

export const instructorSchema = z
  .object({ userId: z.string().uuid() })
  .strict();

export const categorySchema = z
  .object({
    name: z.string().trim().min(1).max(100),
    position: z.number().int().min(0).max(10_000).optional(),
  })
  .strict();
export type CategoryInput = z.infer<typeof categorySchema>;

export const updateCategorySchema = z
  .object({
    name: z.string().trim().min(1).max(100).optional(),
    position: z.number().int().min(0).max(10_000).optional(),
  })
  .strict();
export type UpdateCategoryInput = z.infer<typeof updateCategorySchema>;

export const transitionSchema = z
  .object({
    action: z.enum([
      "SUBMIT",
      "WITHDRAW",
      "APPROVE",
      "REQUEST_CHANGES",
      "PUBLISH",
    ]),
    versionId: z.string().uuid(),
    comment: z.string().trim().max(2000).optional(),
  })
  .strict();
export type TransitionBody = z.infer<typeof transitionSchema>;
