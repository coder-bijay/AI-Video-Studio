import { Inject, Injectable } from '@nestjs/common';
import type { PrismaClient, WorkspaceSettings } from '@uvs/database';
import type { updateWorkspaceSettingsSchema, z } from '@uvs/validation';
import { PRISMA } from '../infra/tokens.js';

export type WorkspaceSettingsView = Omit<WorkspaceSettings, 'ownerId' | 'updatedAt'> & {
  updatedAt: string;
};

const view = (s: WorkspaceSettings): WorkspaceSettingsView => ({
  channelName: s.channelName,
  channelDescription: s.channelDescription,
  defaultLanguage: s.defaultLanguage,
  defaultDurationSec: s.defaultDurationSec,
  defaultVisualStyle: s.defaultVisualStyle,
  updatedAt: s.updatedAt.toISOString(),
});

@Injectable()
export class SettingsService {
  constructor(@Inject(PRISMA) private readonly prisma: PrismaClient) {}

  async getRaw(ownerId: string): Promise<WorkspaceSettings> {
    const upsert = () =>
      this.prisma.workspaceSettings.upsert({
        where: { ownerId },
        create: { ownerId },
        update: {},
      });
    try {
      return await upsert();
    } catch (err) {
      // Two first requests at once both try to create the row; the loser reads the winner's.
      if ((err as { code?: string }).code !== 'P2002') throw err;
      return upsert();
    }
  }

  async get(ownerId: string) {
    return view(await this.getRaw(ownerId));
  }

  async update(ownerId: string, input: z.output<typeof updateWorkspaceSettingsSchema>) {
    return view(
      await this.prisma.workspaceSettings.upsert({
        where: { ownerId },
        create: { ownerId, ...input },
        update: input,
      }),
    );
  }
}
