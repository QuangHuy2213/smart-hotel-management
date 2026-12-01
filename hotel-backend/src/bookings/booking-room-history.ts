import { BadRequestException } from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client.js';

export const ROOM_TRANSFER_ACTION = 'BOOKING_ROOM_TRANSFERRED';

export interface RoomTransfer {
  id: string;
  bookingId: string;
  hotelId: string;
  detailId: string;
  requestId: string;
  requestHash: string;
  fromRoomId: string;
  fromNumber: string;
  fromType: string;
  toRoomId: string;
  toNumber: string;
  toType: string;
  transferredAt: string;
  reason: string;
  actorId: string;
  actorName: string;
  unitPrice: string;
  pricePolicy: 'KEEP_AGREED_PRICE' | 'CHARGE_DIFFERENCE';
  upgradeAmount: string;
  remainingUnits: number | null;
}

export interface RoomSegment {
  id: string;
  detailId: string;
  roomId: string;
  number: string;
  type: string;
  from: string;
  to: string;
  current: boolean;
}

// AuditLog lưu ảnh chụp phòng và nhân viên tại thời điểm chuyển.
// Không phụ thuộc tên phòng/tên nhân viên bị đổi sau đó.
export function parseRoomTransfer(row: {
  id: bigint;
  entityId: string;
  afterData: Prisma.JsonValue | null;
}): RoomTransfer {
  const data = row.afterData;
  if (!data || typeof data !== 'object' || Array.isArray(data))
    throw new Error('Lịch sử chuyển phòng không đúng định dạng');
  const keys = [
    'hotelId', 'detailId', 'requestId', 'requestHash',
    'fromRoomId', 'fromNumber', 'fromType',
    'toRoomId', 'toNumber', 'toType',
    'transferredAt', 'reason', 'actorId', 'actorName', 'unitPrice',
  ] as const;
  for (const key of keys) {
    if (typeof data[key] !== 'string' || !data[key])
      throw new Error(`Lịch sử chuyển phòng thiếu ${key}`);
  }
  if (!Number.isFinite(new Date(String(data.transferredAt)).getTime()))
    throw new Error('Thời điểm chuyển phòng không hợp lệ');
  return {
    id: row.id.toString(), bookingId: row.entityId,
    pricePolicy: data.pricePolicy === 'CHARGE_DIFFERENCE' ? 'CHARGE_DIFFERENCE' : 'KEEP_AGREED_PRICE',
    upgradeAmount: typeof data.upgradeAmount === 'string' ? data.upgradeAmount : '0.00',
    remainingUnits: typeof data.remainingUnits === 'number' ? data.remainingUnits : null,
    ...Object.fromEntries(keys.map((key) => [key, data[key]])),
  } as RoomTransfer;
}

export async function loadRoomTransfers(
  client: Prisma.TransactionClient,
  bookingIds: string[],
): Promise<Map<string, RoomTransfer[]>> {
  const result = new Map<string, RoomTransfer[]>();
  if (!bookingIds.length) return result;
  const rows = await client.auditLog.findMany({
    where: {
      action: ROOM_TRANSFER_ACTION, entityType: 'Booking',
      entityId: { in: [...new Set(bookingIds)] },
    },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    take: 10001,
    select: { id: true, entityId: true, afterData: true },
  });
  if (rows.length > 10000)
    throw new BadRequestException('Quá nhiều lịch sử; hãy thu hẹp khoảng xem');
  for (const row of rows) {
    const item = parseRoomTransfer(row);
    const items = result.get(item.bookingId) ?? [];
    items.push(item);
    result.set(item.bookingId, items);
  }
  return result;
}

// BookingDetail giữ một dòng tính tiền ổn định, trỏ tới phòng hiện tại.
// Chia khoảng ở thực tế bằng các mốc chuyển; không tạo lại dòng tiền phòng.
export function roomSegments(
  details: { id: string; roomId: string; number: string; type: string }[],
  transfers: RoomTransfer[],
  arrival: Date,
  departure: Date,
): RoomSegment[] {
  const segments: RoomSegment[] = [];
  for (const detail of details) {
    const moves = transfers.filter((row) => row.detailId === detail.id);
    let start = arrival;
    for (const [index, move] of moves.entries()) {
      const end = new Date(move.transferredAt);
      if (end > start) segments.push({
        id: `${detail.id}:${index}`, detailId: detail.id,
        roomId: move.fromRoomId, number: move.fromNumber,
        type: move.fromType, from: start.toISOString(),
        to: end.toISOString(), current: false,
      });
      start = end;
    }
    if (departure > start) segments.push({
      id: `${detail.id}:current`, detailId: detail.id,
      roomId: detail.roomId, number: detail.number, type: detail.type,
      from: start.toISOString(), to: departure.toISOString(), current: true,
    });
  }
  return segments;
}