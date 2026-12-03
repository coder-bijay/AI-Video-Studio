import { z } from '@uvs/validation';

export const loginSchema = z.object({
  email: z
    .email()
    .max(254)
    .transform((e) => e.toLowerCase().trim()),
  password: z.string().min(1).max(1024),
});
export type LoginDto = z.infer<typeof loginSchema>;
