import { z } from 'zod';

export const SOCIAL_PLATFORMS = ['YOUTUBE', 'INSTAGRAM', 'TIKTOK'] as const;
export const socialPlatformSchema = z
  .string()
  .toUpperCase()
  .pipe(z.enum(SOCIAL_PLATFORMS, { error: 'Unknown platform' }));

/** What the platform sent back to our callback page. `error` means the user declined. */
export const oauthCallbackSchema = z
  .strictObject({
    code: z.string().trim().min(1).max(4000).optional(),
    state: z.string().trim().min(16).max(200),
    error: z.string().trim().max(200).optional(),
    errorDescription: z.string().trim().max(500).optional(),
  })
  .refine((v) => !!v.code || !!v.error, { error: 'A code or an error is required' });
export type OAuthCallback = z.output<typeof oauthCallbackSchema>;

/** An admin saving a platform's OAuth app keys in the app (Phase 24). */
export const saveAppCredentialSchema = z.strictObject({
  clientId: z
    .string()
    .trim()
    .min(4, { error: 'Enter the app’s client ID (or client key)' })
    .max(300),
  clientSecret: z.string().trim().min(8, { error: 'Enter the app’s client secret' }).max(500),
});
export type SaveAppCredential = z.output<typeof saveAppCredentialSchema>;

/** Change whether one of a project's accounts is pre-selected when publishing. */
export const updateProjectAccountSchema = z.strictObject({ isDefault: z.boolean() });
export type UpdateProjectAccount = z.output<typeof updateProjectAccountSchema>;
