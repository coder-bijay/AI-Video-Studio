import { BadRequestException, Body, ConflictException, Controller, Delete, Get, HttpCode, Param, Put } from '@nestjs/common';
import type { z } from 'zod';
import { decryptSecret, encryptSecret } from '@avs/config';
import type { PrismaClient } from '@avs/database';
import { appCredentialKey, createAdapters, decodeAppCredentials, envAppPlatforms } from '@avs/publishing-core';
import { Platform } from '@avs/shared-types';
import { AppCredentialsSchema } from '@avs/validation';
import { config, CurrentUser, Db, ZodPipe, type AuthUser } from '../common/common';
import { audit } from '../common/audit';

export const redirectUri = (p: Platform) => `${config.WEB_URL.replace(/\/$/, '')}/api/v1/social-accounts/${p.toLowerCase()}/callback`;

export const toPlatform = (p: string): Platform => {
  const up = p.toUpperCase();
  if (!(up in Platform)) throw new BadRequestException('Unknown platform');
  return up as Platform;
};

/** The owner's app keys (saved on the Social accounts page), decrypted; .env fills the gaps. */
export async function ownerAppCredentials(db: PrismaClient, ownerId: string) {
  if (!config.ENCRYPTION_KEY) return {};
  const rows = await db.providerCredential.findMany({ where: { ownerId, provider: { startsWith: 'app:' } }, select: { provider: true, secretEnc: true } });
  return decodeAppCredentials(rows, (enc) => decryptSecret(enc, { k1: config.ENCRYPTION_KEY }));
}

export async function ownerAdapters(db: PrismaClient, ownerId: string) {
  return createAdapters(config, await ownerAppCredentials(db, ownerId));
}

/**
 * Developer-app keys per platform, entered from the UI. The secret is stored encrypted
 * (AES-256-GCM) and never returned; the client id is shown so the owner can tell which app it is.
 */
@Controller('platform-apps')
export class PlatformAppsController {
  constructor(private readonly db: Db) {}

  @Get()
  async list(@CurrentUser() u: AuthUser) {
    const saved = await ownerAppCredentials(this.db.client, u.id);
    const fromEnv = envAppPlatforms(config);
    const adapters = createAdapters(config, saved);
    return Object.values(adapters).map((a) => {
      const c = a.capabilities();
      const mine = saved[c.platform];
      const redirect = redirectUri(c.platform);
      return {
        platform: c.platform,
        source: mine ? ('saved' as const) : fromEnv.includes(c.platform) ? ('server' as const) : null,
        clientId: mine?.clientId ?? null,
        redirectUri: redirect,
        // The site's own address decides whether this platform can be connected from here.
        redirectAllowed: !c.setup.httpsOnly || redirect.startsWith('https://'),
        setup: c.setup,
        requirements: c.requirements,
      };
    });
  }

  @Put(':platform')
  async save(@CurrentUser() u: AuthUser, @Param('platform') p: string, @Body(new ZodPipe(AppCredentialsSchema)) b: z.infer<typeof AppCredentialsSchema>) {
    const platform = toPlatform(p);
    if (!config.ENCRYPTION_KEY) throw new ConflictException('ENCRYPTION_KEY is not set on the server, so keys cannot be stored safely');
    const secretEnc = encryptSecret(JSON.stringify({ clientId: b.clientId, clientSecret: b.clientSecret }), config.ENCRYPTION_KEY);
    const provider = appCredentialKey(platform);
    await this.db.client.providerCredential.upsert({
      where: { ownerId_provider: { ownerId: u.id, provider } },
      update: { secretEnc },
      create: { ownerId: u.id, provider, secretEnc },
    });
    await audit(this.db.client, u.id, 'ProviderCredential', provider, 'app_keys_saved', { platform });
    return { platform, source: 'saved', clientId: b.clientId };
  }

  /** Removes the saved keys. Connected accounts stay, but cannot refresh or post until keys exist again. */
  @Delete(':platform')
  @HttpCode(204)
  async remove(@CurrentUser() u: AuthUser, @Param('platform') p: string) {
    const provider = appCredentialKey(toPlatform(p));
    const { count } = await this.db.client.providerCredential.deleteMany({ where: { ownerId: u.id, provider } });
    if (count) await audit(this.db.client, u.id, 'ProviderCredential', provider, 'app_keys_removed');
  }
}
