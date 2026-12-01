import { ForbiddenException, Injectable } from '@nestjs/common';
import ExcelJS from 'exceljs';
import type { AuthenticatedUser } from '../auth/interfaces/auth-user.interface.js';
import { Prisma } from '../generated/prisma/client.js';
import { RoomInventoryAccessService } from '../hotel-access/room-inventory-access.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { businessDateRange } from './business-access.js';

type Money = Prisma.Decimal;
type FlowRow = {
  day: string;
  room: Money;
  service: Money;
  surcharge: Money;
  received: Money;
};
type NightRow = { day: string; roomNights: bigint; capacity: bigint; roomRevenue: Money };
const dec = (v: Prisma.Decimal | string | number | null | undefined) =>
  new Prisma.Decimal(v ?? 0);

@Injectable()
export class ReportsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: RoomInventoryAccessService,
  ) { }
  async overview(
    actor: AuthenticatedUser,
    query: { from: string; to: string; hotelId?: string },
  ) {
    const range = businessDateRange(query.from, query.to);
    return this.prisma.$transaction(
      async (tx) => {
        const ids = await this.access.readableIds(actor, tx);
        if (query.hotelId && ids !== null && !ids.includes(query.hotelId))
          throw new ForbiddenException('Khách sạn ngoài phạm vi báo cáo');
        const selected = query.hotelId ? [query.hotelId] : ids;
        const scoped = (field: string) =>
          selected === null
            ? Prisma.sql`TRUE`
            : selected.length
              ? Prisma.sql`${Prisma.raw(field)} IN (${Prisma.join(selected.map((id) => Prisma.sql`${id}::uuid`))})`
              : Prisma.sql`FALSE`;
        const flows = await tx.$queryRaw<FlowRow[]>(Prisma.sql`
        SELECT to_char(p.paid_at AT TIME ZONE 'Asia/Ho_Chi_Minh', 'YYYY-MM-DD') AS day,
          COALESCE(SUM(p.amount) FILTER (WHERE p.purpose = 'ROOM_BOOKING'),0) AS room,
          COALESCE(SUM(p.amount) FILTER (WHERE p.purpose = 'PRODUCT_USAGE'),0) AS service,
          COALESCE(SUM(p.amount) FILTER (WHERE p.purpose = 'STAY_CHARGE'),0) AS surcharge,
          COALESCE(SUM(p.amount),0) AS received
        FROM payments p JOIN bookings b ON b.id = p.booking_id
        WHERE ${scoped('b.hotel_id')} AND p.currency = 'VND'
          AND p.status IN ('SUCCESS','PARTIALLY_REFUNDED','REFUNDED')
          AND p.paid_at >= ${range.start} AND p.paid_at < ${range.end}
        GROUP BY 1 ORDER BY 1`);
        const refunds = await tx.$queryRaw<{ day: string; amount: Money }[]>(Prisma.sql`
        SELECT to_char(r.completed_at AT TIME ZONE 'Asia/Ho_Chi_Minh','YYYY-MM-DD') AS day,
          SUM(r.amount) AS amount FROM refunds r JOIN payments p ON p.id = r.payment_id
          JOIN bookings b ON b.id = p.booking_id
        WHERE ${scoped('b.hotel_id')} AND p.currency = 'VND' AND r.status = 'SUCCESS'
          AND r.completed_at >= ${range.start} AND r.completed_at < ${range.end}
        GROUP BY 1 ORDER BY 1`);
        const nights = await tx.$queryRaw<NightRow[]>(Prisma.sql`
        WITH days AS (
          SELECT d::date AS day FROM generate_series(${range.from}::date, ${range.to}::date, interval '1 day') d
        ), booking_totals AS (
          SELECT booking_id, SUM(subtotal) AS subtotal
          FROM booking_details GROUP BY booking_id
        ), capacities AS (
          SELECT d.day, count(r.id)::bigint AS capacity FROM days d LEFT JOIN rooms r ON
            ${scoped('r.hotel_id')} AND r.created_at < ((d.day + 1)::timestamp AT TIME ZONE 'Asia/Ho_Chi_Minh')
            AND (r.in_service_date IS NULL OR r.in_service_date <= d.day)
          GROUP BY d.day
        ), sold AS (
          SELECT d.day, count(DISTINCT bd.room_id)::bigint AS sold,
            COALESCE(SUM(
              COALESCE((SELECT (price->>'price')::numeric FROM jsonb_array_elements(
                CASE WHEN jsonb_typeof(bd.nightly_prices) = 'array' THEN bd.nightly_prices ELSE '[]'::jsonb END
              ) price WHERE price->>'date' = to_char(d.day,'YYYY-MM-DD')
                AND price->>'price' ~ '^[0-9]+([.][0-9]{1,2})?$' LIMIT 1),
                bd.subtotal / NULLIF(bd.nights,0))
              * (bt.subtotal - b.discount_amount) / NULLIF(bt.subtotal,0)
            ),0) AS revenue
          FROM days d
          JOIN booking_details bd ON bd.check_in <= d.day AND bd.check_out > d.day
          JOIN booking_totals bt ON bt.booking_id = bd.booking_id
          JOIN bookings b ON b.id = bd.booking_id
            AND ${scoped('b.hotel_id')} AND b.currency = 'VND'
            AND bd.pricing_unit = 'NIGHT' AND b.status IN ('CHECKED_IN','CHECKED_OUT')
            AND d.day <= (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Ho_Chi_Minh')::date
            AND d.day >= COALESCE((b.checked_in_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date,bd.check_in)
            AND d.day < COALESCE((b.checked_out_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date,bd.check_out)
          GROUP BY d.day
        ) SELECT to_char(c.day,'YYYY-MM-DD') AS day, c.capacity,
          COALESCE(s.sold,0)::bigint AS "roomNights", COALESCE(s.revenue,0) AS "roomRevenue"
          FROM capacities c LEFT JOIN sold s ON s.day = c.day ORDER BY c.day`);
        const commissions = await tx.$queryRaw<{ amount: Money }[]>(Prisma.sql`
        SELECT COALESCE(SUM(c.commission_amount-c.refunded_commission_amount),0) AS amount
        FROM platform_commissions c WHERE ${scoped('c.hotel_id')}
          AND c.currency='VND' AND c.status IN ('EARNED','SETTLED')
          AND c.earned_at >= ${range.start} AND c.earned_at < ${range.end}`);
        const bookings = await tx.booking.groupBy({
          by: ['status'],
          where: {
            ...(selected !== null ? { hotelId: { in: selected } } : {}),
            createdAt: { gte: range.start, lt: range.end },
          },
          _count: { _all: true },
        });
        const top = await tx.$queryRaw<
          { id: string; name: string; received: Money; refunded: Money }[]
        >(Prisma.sql`
        WITH received AS (
          SELECT b.hotel_id, SUM(p.amount) AS amount FROM payments p JOIN bookings b ON b.id=p.booking_id
          WHERE ${scoped('b.hotel_id')} AND p.currency='VND'
            AND p.status IN ('SUCCESS','PARTIALLY_REFUNDED','REFUNDED')
            AND p.paid_at >= ${range.start} AND p.paid_at < ${range.end} GROUP BY b.hotel_id
        ), refunded AS (
          SELECT b.hotel_id, SUM(r.amount) AS amount FROM refunds r JOIN payments p ON p.id=r.payment_id
            JOIN bookings b ON b.id=p.booking_id WHERE ${scoped('b.hotel_id')} AND p.currency='VND'
            AND r.status='SUCCESS' AND r.completed_at >= ${range.start} AND r.completed_at < ${range.end}
          GROUP BY b.hotel_id
        ) SELECT h.id,h.name,COALESCE(p.amount,0) AS received,COALESCE(r.amount,0) AS refunded
          FROM hotels h LEFT JOIN received p ON p.hotel_id=h.id LEFT JOIN refunded r ON r.hotel_id=h.id
          WHERE ${scoped('h.id')} ORDER BY COALESCE(p.amount,0)-COALESCE(r.amount,0) DESC,h.id LIMIT 50`);
        const byFlow = new Map(flows.map((x) => [x.day, x]));
        const byRefund = new Map(refunds.map((x) => [x.day, x.amount]));
        const data = nights.map((x) => {
          const flow = byFlow.get(x.day),
            refunded = dec(byRefund.get(x.day));
          const roomNights = Number(x.roomNights),
            capacity = Number(x.capacity),
            roomRevenue = dec(x.roomRevenue);
          return {
            day: x.day,
            received: dec(flow?.received).toFixed(2),
            refunded: refunded.toFixed(2),
            netCollected: dec(flow?.received).minus(refunded).toFixed(2),
            roomCollected: dec(flow?.room).toFixed(2),
            serviceCollected: dec(flow?.service).toFixed(2),
            surchargeCollected: dec(flow?.surcharge).toFixed(2),
            roomNights,
            capacity,
            roomRevenue: roomRevenue.toFixed(2),
            occupancy: capacity ? (roomNights / capacity) * 100 : null,
            adr: roomNights ? roomRevenue.div(roomNights).toFixed(2) : null,
            revpar: capacity ? roomRevenue.div(capacity).toFixed(2) : null,
          };
        });
        const sum = (
          key:
            | 'received'
            | 'refunded'
            | 'netCollected'
            | 'roomRevenue'
            | 'roomCollected'
            | 'serviceCollected'
            | 'surchargeCollected',
        ) => data.reduce((a, x) => a.plus(x[key]), dec(0)).toFixed(2);
        const capacity = data.reduce((a, x) => a + x.capacity, 0),
          roomNights = data.reduce((a, x) => a + x.roomNights, 0);
        const summary = {
          received: sum('received'),
          refunded: sum('refunded'),
          netCollected: sum('netCollected'),
          roomCollected: sum('roomCollected'),
          serviceCollected: sum('serviceCollected'),
          surchargeCollected: sum('surchargeCollected'),
          roomRevenue: sum('roomRevenue'),
          roomNights,
          capacity,
          occupancy: capacity ? (roomNights / capacity) * 100 : null,
          adr: roomNights ? dec(sum('roomRevenue')).div(roomNights).toFixed(2) : null,
          revpar: capacity ? dec(sum('roomRevenue')).div(capacity).toFixed(2) : null,
          effectiveCommission: dec(commissions[0]?.amount).toFixed(2),
          bookingsCreated: bookings.reduce((a, x) => a + x._count._all, 0),
        };
        return {
          criteria: {
            from: range.from,
            to: range.to,
            hotelId: query.hotelId ?? null,
            timeZone: 'Asia/Ho_Chi_Minh',
          },
          summary,
          data,
          bookings: bookings.map((x) => ({ status: x.status, count: x._count._all })),
          hotels: top.map((x) => ({
            id: x.id,
            name: x.name,
            received: dec(x.received).toFixed(2),
            refunded: dec(x.refunded).toFixed(2),
            netCollected: dec(x.received).minus(x.refunded).toFixed(2),
          })),
          notes: [
            'Thu/hoàn được ghi theo ngày thanh toán/hoàn thành thực tế, không phải tổng giá trị booking.',
            'ADR/RevPAR dùng các đêm phòng đã/đang lưu trú theo ngày nhận/trả thực tế của booking NIGHT, không tính ngày tương lai; đã phân bổ giảm giá, chưa gồm thuế/phụ thu.',
            'Năng lực phòng dùng danh mục phòng hiện có và ngày đưa vào hoạt động; chưa có lịch sử tạm ngưng phòng theo ngày.',
            'Hoa hồng theo ngày ghi nhận EARNED và số hoàn đã xác nhận đến thời điểm xem báo cáo.',
            'Báo cáo theo VND; tiền thu ròng không đồng nghĩa lợi nhuận.',
          ],
          generatedAt: new Date(),
        };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout: 30000 },
    );
  }
  async excel(
    actor: AuthenticatedUser,
    query: { from: string; to: string; hotelId?: string },
  ) {
    const report = await this.overview(actor, query);
    const workbook = new ExcelJS.Workbook();
    workbook.creator = 'VOYNESTA';
    workbook.created = new Date();
    const daily = workbook.addWorksheet('Theo ngay');
    daily.columns = [
      { header: 'Ngày', key: 'day', width: 15 },
      { header: 'Đã thu', key: 'received', width: 20 },
      { header: 'Đã hoàn', key: 'refunded', width: 20 },
      { header: 'Thu ròng', key: 'netCollected', width: 20 },
      { header: 'Tiền phòng đã thu', key: 'roomCollected', width: 22 },
      { header: 'Dịch vụ đã thu', key: 'serviceCollected', width: 20 },
      { header: 'Phụ thu đã thu', key: 'surchargeCollected', width: 20 },
      { header: 'Đêm phòng', key: 'roomNights', width: 15 },
      { header: 'Năng lực đêm phòng', key: 'capacity', width: 22 },
      { header: 'Sử dụng phòng (%)', key: 'occupancy', width: 22 },
      { header: 'Doanh thu đêm phòng', key: 'roomRevenue', width: 24 },
      { header: 'ADR', key: 'adr', width: 20 },
      { header: 'RevPAR', key: 'revpar', width: 20 },
    ];
    for (const row of report.data)
      daily.addRow(
        Object.fromEntries(
          Object.entries(row).map(([k, v]) => [
            k,
            k === 'day' || v === null ? v : Number(v),
          ]),
        ),
      );
    daily.views = [{ state: 'frozen', ySplit: 1 }];
    daily.autoFilter = { from: 'A1', to: 'M1' };
    const hotels = workbook.addWorksheet('Khach san');
    hotels.columns = [
      { header: 'Khách sạn', key: 'name', width: 40 },
      { header: 'Đã thu', key: 'received', width: 22 },
      { header: 'Đã hoàn', key: 'refunded', width: 22 },
      { header: 'Thu ròng', key: 'netCollected', width: 22 },
    ];
    for (const row of report.hotels)
      hotels.addRow({
        name: row.name,
        received: Number(row.received),
        refunded: Number(row.refunded),
        netCollected: Number(row.netCollected),
      });
    const definitions = workbook.addWorksheet('Dinh nghia');
    definitions.columns = [{ header: 'Định nghĩa và phạm vi', key: 'text', width: 120 }];
    definitions.addRow({
      text: `Từ ${query.from} đến ${query.to}; múi giờ Việt Nam; xuất ${new Date().toISOString()}`,
    });
    for (const note of report.notes) definitions.addRow({ text: note });
    workbook.eachSheet((sheet) => {
      sheet.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
      sheet.getRow(1).fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: 'FF2563EB' },
      };
      sheet.eachRow((row, index) => {
        if (index > 1)
          row.eachCell((cell) => {
            if (typeof cell.value === 'number') cell.numFmt = '#,##0.00';
          });
      });
    });
    return Buffer.from(await workbook.xlsx.writeBuffer());
  }
}