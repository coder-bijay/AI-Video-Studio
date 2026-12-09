import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { PrismaClient, User } from '@uvs/database';
import { AppError } from '../common/errors.js';
import { assertFound } from '../common/owner-scope.js';
import { API_CONFIG, type ApiConfig } from '../config/app-config.js';
import { PRISMA } from '../infra/tokens.js';

export interface UserProfile {
  id: string;
  email: string;
  displayName: string;
  createdAt: string;
  /** May change server-wide settings (the platforms' app keys). */
  isAdmin: boolean;
}

@Injectable()
export class UsersService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(API_CONFIG) private readonly config: ApiConfig,
  ) {}

  /** Admins: the ADMIN_EMAILS list, or the first account when that list is empty. */
  async isAdmin(u: Pick<User, 'id' | 'email'>): Promise<boolean> {
    const list = (this.config.ADMIN_EMAILS ?? '')
      .split(',')
      .map((e) => e.trim().toLowerCase())
      .filter(Boolean);
    if (list.length) return list.includes(u.email.toLowerCase());
    const first = await this.prisma.user.findFirst({
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: { id: true },
    });
    return first?.id === u.id;
  }

  async assertAdmin(userId: string): Promise<void> {
    if (!(await this.isAdmin(await this.getById(userId))))
      throw new AppError(
        HttpStatus.FORBIDDEN,
        'ADMIN_ONLY',
        'Only an admin can change this setting',
      );
  }

  findByEmail(email: string): Promise<User | null> {
    return this.prisma.user.findUnique({ where: { email: email.toLowerCase() } });
  }

  async getById(id: string): Promise<User> {
    return assertFound(await this.prisma.user.findUnique({ where: { id } }), 'User');
  }

  async updateProfile(id: string, data: { displayName: string }): Promise<User> {
    return this.prisma.user.update({ where: { id }, data });
  }

  /** Public projection: never exposes passwordHash. */
  async toProfile(u: User): Promise<UserProfile> {
    return {
      id: u.id,
      email: u.email,
      displayName: u.displayName,
      createdAt: u.createdAt.toISOString(),
      isAdmin: await this.isAdmin(u),
    };
  }
}
