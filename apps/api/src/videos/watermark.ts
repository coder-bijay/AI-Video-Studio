import { BadRequestException } from '@nestjs/common';
import type { WatermarkSetting } from '@avs/shared-types';

interface AssetLookup {
  asset: {
    findFirst(args: { where: { id: string; ownerId: string; confirmed: boolean; type: 'IMAGE' }; select: { id: true } }): Promise<{ id: string } | null>;
  };
}

/**
 * A logo watermark must be one of the owner's own checked images; anything else (another owner's
 * id, a clip, a file still being scanned) is refused the same way, so ids reveal nothing.
 */
export async function assertOwnLogo(db: AssetLookup, ownerId: string, w: Pick<WatermarkSetting, 'logoAssetId'> | null | undefined): Promise<void> {
  if (!w?.logoAssetId) return;
  const found = await db.asset.findFirst({ where: { id: w.logoAssetId, ownerId, confirmed: true, type: 'IMAGE' }, select: { id: true } });
  if (!found) throw new BadRequestException('The watermark logo must be one of your own images.');
}
