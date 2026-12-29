import { z } from "zod";

export const platformNameSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(1, "Platform adı boş olamaz.")
      .max(60, "Platform adı en fazla 60 karakter olabilir."),
  })
  .strict();
export type PlatformNameInput = z.infer<typeof platformNameSchema>;
