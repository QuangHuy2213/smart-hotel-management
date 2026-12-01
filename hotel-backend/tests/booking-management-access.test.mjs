import 'reflect-metadata';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Reflector } from '@nestjs/core';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { HotelAccessService } from '../dist/hotel-access/hotel-access.service.js';
import { BookingManagementService } from '../dist/bookings/booking-management.service.js';
import { BookingManagementController } from '../dist/bookings/booking-management.controller.js';
import { BookingsModule } from '../dist/bookings/bookings.module.js';
import { PrismaService } from '../dist/prisma/prisma.service.js';
import { RolesGuard } from '../dist/auth/guards/roles.guard.js';
import {
  CommissionService,
} from '../dist/finance/commission.service.js';

const actor = (role, id = role.toLowerCase()) => ({
  id, role, email: `${id}@example.test`, fullName: id,
});
const admin = actor('ADMIN');
const customer = actor('CUSTOMER');
const staff = actor('STAFF');
const operations = ['completeCashPayment', 'checkIn', 'checkOut'];
const query = { page: 1, limit: 20 };
const forbidden = (error) => error.getStatus?.() === 403;
const notFound = (error) => error.getStatus?.() === 404;

function fixture({ assigned = ['hotel-a'], status = 'CONFIRMED' } = {}) {
  const calls = [];
  const assignments = assigned.map((hotelId) => ({
    id: `assignment-${hotelId}`, hotelId, userId: staff.id,
    isActive: true, user: { role: 'STAFF', status: 'ACTIVE' },
  }));
  const now = new Date();
  const payment = {
    id: 'payment-a', bookingId: 'booking-a', method: 'CASH',
    status: 'PENDING', amount: '1000000', currency: 'VND',
    paidAt: null, createdAt: now, updatedAt: now,
  };
  const makeBooking = (hotelId, id) => ({
    id, hotelId, code: `BK-${id}`, userId: 'customer', status,
    checkIn: new Date('2026-09-30T00:00:00Z'),
    checkOut: new Date('2026-10-01T00:00:00Z'),
    totalAmount: '1000000', subtotal: '1000000', discountAmount: '0',
    taxAmount: '0', currency: 'VND', nights: 1, adults: 1, children: 0,
    guestName: 'Guest', guestEmail: 'guest@example.test', guestPhone: '0900000000',
    user: { id: 'customer', fullName: 'Guest' },
    hotel: { id: hotelId, name: hotelId, slug: hotelId },
    payments: [{ ...payment, bookingId: id }],
    details: [{
      id: `detail-${id}`, roomId: `room-${id}`, adults: 1, children: 0,
      pricePerNight: '1000000', subtotal: '1000000',
      room: {
        id: `room-${id}`, roomNumber: '101', floor: 1,
        isActive: true, status: status === 'CHECKED_IN' ? 'OCCUPIED' : 'AVAILABLE',
        roomType: { id: 'type-a', name: 'Standard', slug: 'standard', areaSqm: null },
      },
    }],
  });
  const bookings = [makeBooking('hotel-a', 'booking-a'), makeBooking('hotel-b', 'booking-b')];
  const eligibleAssignment = (entry, where) =>
    entry.userId === where.userId && entry.isActive === where.isActive &&
    (!where.hotelId || entry.hotelId === where.hotelId) &&
    entry.user.role === where.user.is.role && entry.user.status === where.user.is.status;
  const matchingBooking = (entry, where) =>
    (!where.id || entry.id === where.id) &&
    (!where.hotelId || (typeof where.hotelId === 'string'
      ? entry.hotelId === where.hotelId : where.hotelId.in.includes(entry.hotelId)));
  const hotelStaff = {
    findMany: async ({ where }) => assignments.filter((entry) => eligibleAssignment(entry, where)),
    findFirst: async ({ where }) => assignments.find((entry) => eligibleAssignment(entry, where)) ?? null,
  };
  const booking = {
    findMany: async ({ where }) => bookings.filter((entry) => matchingBooking(entry, where)),
    count: async ({ where }) => bookings.filter((entry) => matchingBooking(entry, where)).length,
    findFirst: async ({ where }) => bookings.find((entry) => matchingBooking(entry, where)) ?? null,
    updateMany: async (args) => {
      calls.push(['booking.updateMany', args]);
      const entry = bookings.find((item) => item.id === args.where.id);
      if (entry) Object.assign(entry, args.data);
      return { count: entry ? 1 : 0 };
    },
    findUniqueOrThrow: async ({ where }) => {
      const entry = bookings.find((item) => item.id === where.id);
      // Real mutation serializers do not select hotelId into the response.
      const { hotelId, ...result } = entry;
      return result;
    },
  };
  const transaction = {
    hotelStaff, booking,
    payment: {
      updateMany: async (args) => {
        calls.push(['payment.updateMany', args]);
        Object.assign(payment, args.data);
        return { count: 1 };
      },
      findUniqueOrThrow: async () => ({
        ...payment,

        booking: {
          hotel: {
            id: 'hotel-a',
            partnerId: null,
            partner: null,
          },
        },
      }),
    },
    room: {
      updateMany: async (args) => {
        calls.push(['room.updateMany', args]);
        for (const entry of bookings) for (const detail of entry.details) {
          if (args.where.id.in.includes(detail.room.id)) Object.assign(detail.room, args.data);
        }
        return { count: args.where.id.in.length };
      },
    },
    notification: { create: async (args) => { calls.push(['notification.create', args]); } },
    outboxEvent: { create: async (args) => { calls.push(['outboxEvent.create', args]); } },
  };
  const prisma = {
    hotelStaff, booking,
    $transaction: async (callback) => {
      calls.push(['transaction']);
      return callback(transaction);
    },
  };
  const access = new HotelAccessService(prisma);
  const service = new BookingManagementService(
    prisma,
    access,
    new CommissionService(),
  );
  service.getTodayInVietnam = () => new Date('2026-09-30T00:00:00Z');
  return { calls, assignments, bookings, transaction, prisma, access, service };
}

test('Nest resolves HotelAccess dependency through BookingsModule', async () => {
  const { prisma } = fixture();
  const moduleRef = await Test.createTestingModule({ imports: [
    ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true }),
    BookingsModule,
  ] })
    .overrideProvider(PrismaService).useValue(prisma)
    .overrideProvider(ConfigService).useValue({
      get: () => undefined, getOrThrow: () => 'local-test-secret',
    }).compile();
  try {
    assert.ok(moduleRef.get(BookingManagementService));
    assert.ok(moduleRef.get(HotelAccessService));
  } finally {
    await moduleRef.close();
  }
});

test('RolesGuard permits management reads but restricts every operation to STAFF', () => {
  const guard = new RolesGuard(new Reflector());
  for (const method of ['findAll', 'findOne', ...operations]) {
    for (const user of [admin, staff, customer]) {
      const context = {
        getHandler: () => BookingManagementController.prototype[method],
        getClass: () => BookingManagementController,
        switchToHttp: () => ({ getRequest: () => ({ user }) }),
      };
      const expected = user.role === 'STAFF' ||
        (user.role === 'ADMIN' && !operations.includes(method));
      assert.equal(guard.canActivate(context), expected, `${method} / ${user.role}`);
    }
  }
});

for (const method of operations) {
  for (const user of [admin, customer]) {
    test(`${method}: service rejects ${user.role} before database writes`, async () => {
      const { service, calls } = fixture();
      await assert.rejects(service[method](user, 'booking-a'), forbidden);
      assert.deepEqual(calls, []);
    });
  }
  test(`${method}: STAFF A cannot operate booking B`, async () => {
    const { service, calls } = fixture();
    await assert.rejects(service[method](staff, 'booking-b'), notFound);
    assert.deepEqual(calls, []);
  });
  test(`${method}: no assignment denies booking A`, async () => {
    const { service, calls } = fixture({ assigned: [] });
    await assert.rejects(service[method](staff, 'booking-a'), notFound);
    assert.deepEqual(calls, []);
  });
  test(`${method}: revoked assignment is checked again in transaction`, async () => {
    const { service, prisma, transaction, assignments, calls, bookings } = fixture({
      status: method === 'checkOut' ? 'CHECKED_IN' : 'CONFIRMED',
    });
    if (method === 'checkIn') bookings[0].payments[0].status = 'SUCCESS';
    prisma.$transaction = async (callback) => {
      assignments[0].isActive = false;
      return callback(transaction);
    };
    await assert.rejects(service[method](staff, 'booking-a'), forbidden);
    assert.deepEqual(calls, []);
  });
  test(`${method}: assigned STAFF succeeds with existing response contract`, async () => {
    const { service, bookings, calls } = fixture({
      status: method === 'checkOut' ? 'CHECKED_IN' : 'CONFIRMED',
    });
    if (method === 'checkIn') bookings[0].payments[0].status = 'SUCCESS';
    const result = await service[method](staff, 'booking-a');
    if (method === 'completeCashPayment') {
      assert.equal(result.payment.status, 'SUCCESS');
      assert.equal(result.payment.amount, '1000000');
    } else {
      assert.equal(result.booking.status, method === 'checkIn' ? 'CHECKED_IN' : 'CHECKED_OUT');
      assert.equal(result.booking.rooms.length, 1);
      assert.equal(result.booking.room.id, result.booking.rooms[0].id);
      assert.equal('hotelId' in result.booking, false);
    }
    assert.equal(calls.filter(([name]) => name === 'notification.create').length, 1);
    assert.equal(calls.filter(([name]) => name === 'outboxEvent.create').length, 1);
  });
}

test('ADMIN reads across hotels; STAFF reads only assigned hotels and count', async () => {
  const { service, calls } = fixture();
  const all = await service.findAll(admin, query);
  assert.equal(all.meta.total, 2);
  const scoped = await service.findAll(staff, query);
  assert.equal(scoped.meta.total, 1);
  assert.deepEqual(scoped.data.map((entry) => entry.hotel.id), ['hotel-a']);
  assert.deepEqual(calls.at(-1)[1].where.hotelId, { in: ['hotel-a'] });
  const detail = await service.findOne(admin, 'booking-b');
  assert.equal(detail.hotel.id, 'hotel-b');
  await assert.rejects(service.findOne(staff, 'booking-b'), notFound);
});

test('Explicit hotel filter outside assignment is forbidden before maintenance writes', async () => {
  const { service, calls } = fixture();
  await assert.rejects(service.findAll(staff, { ...query, hotelId: 'hotel-b' }), forbidden);
  assert.deepEqual(calls, []);
});

test('CUSTOMER cannot bypass controller by calling management read service', async () => {
  const { service, calls } = fixture();
  await assert.rejects(service.findAll(customer, query), forbidden);
  await assert.rejects(service.findOne(customer, 'booking-a'), forbidden);
  assert.deepEqual(calls, []);
});

test('Unassigned STAFF gets an empty list; STAFF assigned to A and B can read both', async () => {
  const empty = await fixture({ assigned: [] }).service.findAll(staff, query);
  assert.deepEqual(empty.data, []);
  assert.equal(empty.meta.total, 0);
  const both = await fixture({ assigned: ['hotel-a', 'hotel-b'] }).service.findAll(staff, query);
  assert.equal(both.meta.total, 2);
});

for (const condition of ['inactive assignment', 'banned user', 'changed role']) {
  test(`HotelAccess denies ${condition}`, async () => {
    const { access, assignments } = fixture();
    if (condition === 'inactive assignment') assignments[0].isActive = false;
    if (condition === 'banned user') assignments[0].user.status = 'BANNED';
    if (condition === 'changed role') assignments[0].user.role = 'CUSTOMER';
    assert.deepEqual(await access.getReadableHotelIds(staff), []);
    await assert.rejects(access.assertCanOperateHotel(staff, 'hotel-a'), forbidden);
  });
}

test('A STAFF assignment cannot grant ADMIN operational rights', async () => {
  const { access, assignments } = fixture();
  assignments[0].userId = admin.id;
  assignments[0].user.role = 'ADMIN';
  await assert.rejects(access.assertCanOperateHotel(admin, 'hotel-a'), forbidden);
});