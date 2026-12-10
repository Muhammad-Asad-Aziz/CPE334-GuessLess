import { Role } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { InvalidStateTransitionError, NotFoundError } from '../errors';

export interface UserSummary {
  id: string;
  email: string;
  displayName: string;
  role: Role;
  isActive: boolean;
  createdAt: string;
}

export interface PaginatedUsersResult {
  data: UserSummary[];
  meta: {
    page: number;
    pageSize: number;
    total: number;
  };
}

// Explicit safe projection: passwordHash is never selected or returned (NFR-08).
const USER_SAFE_SELECT = {
  id: true,
  email: true,
  displayName: true,
  role: true,
  isActive: true,
  createdAt: true,
} as const;

type SafeUserRow = {
  id: string;
  email: string;
  displayName: string;
  role: Role;
  isActive: boolean;
  createdAt: Date;
};

function toUserSummary(row: SafeUserRow): UserSummary {
  return {
    id: row.id,
    email: row.email,
    displayName: row.displayName,
    role: row.role,
    isActive: row.isActive,
    createdAt: row.createdAt.toISOString(),
  };
}

export class UserService {
  static async listUsers(page: number, pageSize: number): Promise<PaginatedUsersResult> {
    const skip = (page - 1) * pageSize;

    const [users, total] = await prisma.$transaction([
      prisma.user.findMany({
        select: USER_SAFE_SELECT,
        orderBy: [{ createdAt: 'asc' }, { email: 'asc' }],
        skip,
        take: pageSize,
      }),
      prisma.user.count(),
    ]);

    return {
      data: users.map(toUserSummary),
      meta: {
        page,
        pageSize,
        total,
      },
    };
  }

  static async setUserActive(
    callerId: string,
    userId: string,
    isActive: boolean
  ): Promise<UserSummary> {
    if (userId === callerId && isActive === false) {
      throw new InvalidStateTransitionError('You cannot disable your own account.');
    }

    const existing = await prisma.user.findUnique({
      where: { id: userId },
      select: { id: true },
    });

    if (!existing) {
      throw new NotFoundError('User not found.');
    }

    try {
      const updated = await prisma.user.update({
        where: { id: userId },
        data: { isActive },
        select: USER_SAFE_SELECT,
      });

      return toUserSummary(updated);
    } catch (err: unknown) {
      if (err && typeof err === 'object' && 'code' in err && (err as { code?: unknown }).code === 'P2025') {
        throw new NotFoundError('User not found.');
      }
      throw err;
    }
  }
}
