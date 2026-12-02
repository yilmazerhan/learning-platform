import { z } from "zod";

export const templateSchema = z
  .object({
    heading: z.string().trim().min(1).max(80),
    body: z.string().trim().min(1).max(500),
    signerName: z.string().trim().max(80),
    signerTitle: z.string().trim().max(80),
  })
  .strict();
export type TemplateInput = z.infer<typeof templateSchema>;

export const revokeSchema = z
  .object({
    reason: z.string().trim().min(3, "İptal gerekçesi yazın.").max(500),
  })
  .strict();
export type RevokeInput = z.infer<typeof revokeSchema>;
