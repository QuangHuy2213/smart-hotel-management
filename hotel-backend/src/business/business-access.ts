import {
  BadRequestException,
  ForbiddenException,
} from '@nestjs/common';

import type {
  AuthenticatedUser,
} from '../auth/interfaces/auth-user.interface.js';

import {
  Prisma,
  UserRole,
  UserStatus,
} from '../generated/prisma/client.js';

export async function assertBusinessActor(
  tx: Prisma.TransactionClient,
  actor: AuthenticatedUser,
  roles: UserRole[] = [
    UserRole.ADMIN,
    UserRole.STAFF,
  ],
) {
  const user = await tx.user.findUnique({
    where: {
      id: actor.id,
    },
  });

  if (
    !user ||
    user.status !== UserStatus.ACTIVE ||
    user.role !== actor.role ||
    !roles.includes(user.role)
  ) {
    throw new ForbiddenException(
      'Tài khoản hoặc quyền không còn hiệu lực',
    );
  }

  return user;
}

export function businessDateRange(
  from: string,
  to: string,
  maximum = 366,
) {
  const millisecondsPerDay =
    24 * 60 * 60 * 1000;

  const millisecondsPerHour =
    60 * 60 * 1000;

  const startDay = new Date(
    `${from}T00:00:00Z`,
  );

  const lastDay = new Date(
    `${to}T00:00:00Z`,
  );

  const days =
    (
      lastDay.getTime() -
      startDay.getTime()
    ) / millisecondsPerDay + 1;

  if (
    !Number.isFinite(days) ||
    !Number.isInteger(days) ||
    days < 1 ||
    days > maximum ||
    startDay.toISOString().slice(0, 10) !==
      from ||
    lastDay.toISOString().slice(0, 10) !==
      to
  ) {
    throw new BadRequestException(
      `Chọn khoảng ngày hợp lệ, tối đa ${maximum} ngày`,
    );
  }

  return {
    from,
    to,
    days,

    start: new Date(
      startDay.getTime() -
      7 * millisecondsPerHour,
    ),

    end: new Date(
      lastDay.getTime() +
      17 * millisecondsPerHour,
    ),
  };
}

export function businessAudit(
  tx: Prisma.TransactionClient,
  actorId: string,
  action: string,
  entityType: string,
  entityId: string,
  hotelId: string | null,
  before: Prisma.InputJsonObject | null,
  after: Prisma.InputJsonObject,
) {
  return tx.auditLog.create({
    data: {
      actorId,
      action,
      entityType,
      entityId,
      hotelId,

      ...(before
        ? {
            beforeData: before,
          }
        : {}),

      afterData: after,
    },
  });
}