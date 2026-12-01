import { createHash } from 'node:crypto';
import { Prisma } from '../generated/prisma/client.js';

export interface CancellationPolicy {
  enabled: boolean;
  freeBeforeHours: number;
  partialBeforeHours: number;
  partialRefundPercent: number;
  description: string;
  version: number;
}
export function cancellationPolicy(value: unknown, version = 0): CancellationPolicy {
  const p =
    value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  const valid =
    p.enabled === true &&
    Number.isInteger(p.freeBeforeHours) &&
    Number.isInteger(p.partialBeforeHours) &&
    Number.isInteger(p.partialRefundPercent) &&
    Number(p.freeBeforeHours) >= Number(p.partialBeforeHours) &&
    Number(p.partialBeforeHours) >= 0 &&
    Number(p.freeBeforeHours) <= 8760 &&
    Number(p.partialRefundPercent) >= 0 &&
    Number(p.partialRefundPercent) <= 100;
  return {
    enabled: valid,
    freeBeforeHours: valid ? Number(p.freeBeforeHours) : 48,
    partialBeforeHours: valid ? Number(p.partialBeforeHours) : 24,
    partialRefundPercent: valid ? Number(p.partialRefundPercent) : 50,
    description:
      typeof p.description === 'string'
        ? p.description
        : 'Khách sạn xem xét điều kiện hủy và số tiền hoàn theo từng đơn đặt phòng.',
    version: Number.isInteger(p.version) ? Number(p.version) : version,
  };
}
export function cancellationHash(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}
export function inputJson(value: unknown): Prisma.InputJsonObject {
  return JSON.parse(JSON.stringify(value ?? {})) as Prisma.InputJsonObject;
}