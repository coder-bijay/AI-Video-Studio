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

/** Starting a connection from a project links the new account to it (Phase 19). */
export const connectSocialSchema = z.strictObject({ projectId: z.uuid().optional() }).default({});
export type ConnectSocial = z.output<typeof connectSocialSchema>;

/** Link an account to a project, or change whether it is pre-selected there. */
export const linkProjectAccountSchema = z
  .strictObject({ isDefault: z.boolean().default(false) })
  .default({ isDefault: false });
export type LinkProjectAccount = z.output<typeof linkProjectAccountSchema>;
