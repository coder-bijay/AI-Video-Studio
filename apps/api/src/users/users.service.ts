import { Inject, Injectable } from '@nestjs/common';
import type { PrismaClient, User } from '@uvs/database';
import { assertFound } from '../common/owner-scope.js';
import { PRISMA } from '../infra/tokens.js';

export interface UserProfile {
  id: string;
  email: string;
  displayName: string;
  createdAt: string;
}

@Injectable()
export class UsersService {
  constructor(@Inject(PRISMA) private readonly prisma: PrismaClient) {}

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
  toProfile(u: User): UserProfile {
    return {
      id: u.id,
      email: u.email,
      displayName: u.displayName,
      createdAt: u.createdAt.toISOString(),
    };
  }
}
