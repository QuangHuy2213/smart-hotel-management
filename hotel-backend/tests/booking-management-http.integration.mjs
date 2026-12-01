import 'reflect-metadata';
import 'dotenv/config';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { access } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { ValidationPipe } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { PrismaPg } from '@prisma/adapter-pg';
import {
  CommissionService,
} from '../dist/finance/commission.service.js';

// Dùng các class đã build, giữ metadata của Nest/DTO.
// HTTP đi vào một app kiểm thử local, không đi vào server đang chạy trên port 3000.
// PrismaService được thay bằng client của một outer transaction luôn rollback.
// $transaction(callback) của service được chuyển thành SAVEPOINT thật trên cùng DB.
// Không chứng minh commit, worker outbox, isolation/concurrency của app production.

const secrets = new Set();
for (const [name, value] of Object.entries(process.env)) {
  if (value && /PASSWORD|SECRET|DATABASE_URL|DIRECT_URL/.test(name)) secrets.add(value);
}
function safeMessage(error) {
  let value = error instanceof Error ? error.message : 'Lỗi không xác định';
  for (const secret of secrets) value = value.split(secret).join('[REDACTED]');
  return value.slice(0, 2500);
}
function ensure(condition, message) {
  if (!condition) throw new Error(message);
}

async function loadBuilt(relativeFile, exportName) {
  const matches = [];
  for (const root of ['dist', 'dist/src']) {
    const candidate = path.resolve(root, relativeFile);
    try { await access(candidate); matches.push(candidate); } catch { /* Không có layout này. */ }
  }
  ensure(matches.length === 1,
    `Cần đúng một bản build ${relativeFile}, tìm thấy ${matches.length}. Chạy npm run build và kiểm tra dist.`);
  const module = await import(pathToFileURL(matches[0]).href);
  ensure(module[exportName], `Bản build ${relativeFile} thiếu export ${exportName}.`);
  return module[exportName];
}

// Bao adapter ở public IO boundary: một Prisma query có thể sinh nhiều SQL
// queryRaw/executeRaw đồng thời, kể cả khi lời gọi model đã được xếp hàng.
// Chỉ dùng trong harness này; không sửa pg, node_modules hoặc PrismaService thật.
export function createSerializedAdapterFactory(factory, metrics = {}) {
  const wrapped = new WeakMap();
  metrics.sqlCalls = 0;
  metrics.maxConcurrentPerConnection = 0;
  function wrapDriver(driver) {
    if (wrapped.has(driver)) return wrapped.get(driver);
    let tail = Promise.resolve();
    let activeSql = 0;
    const enqueue = (action) => {
      const result = tail.then(action);
      tail = result.then(() => undefined, () => undefined);
      return result;
    };
    const result = new Proxy(driver, {
      get(target, key) {
        const operation = Reflect.get(target, key, target);
        if (typeof operation !== 'function') return operation;
        if (key === 'startTransaction') {
          return (...args) => enqueue(async () => wrapDriver(await operation.apply(target, args)));
        }
        if (['queryRaw', 'executeRaw', 'executeScript', 'commit', 'rollback',
          'createSavepoint', 'rollbackToSavepoint', 'releaseSavepoint', 'dispose'].includes(key)) {
          return (...args) => enqueue(async () => {
            const isSql = key === 'queryRaw' || key === 'executeRaw';
            if (isSql) {
              metrics.sqlCalls++;
              activeSql++;
              metrics.maxConcurrentPerConnection = Math.max(metrics.maxConcurrentPerConnection, activeSql);
            }
            try { return await operation.apply(target, args); }
            finally { if (isSql) activeSql--; }
          });
        }
        return operation.bind(target);
      },
    });
    wrapped.set(driver, result);
    return result;
  }
  ensure(typeof factory.connect === 'function', 'Prisma adapter factory thiếu connect().');
  return new Proxy(factory, {
    get(target, key) {
      const operation = Reflect.get(target, key, target);
      if ((key === 'connect' || key === 'connectToShadowDb') && typeof operation === 'function') {
        return async (...args) => wrapDriver(await operation.apply(target, args));
      }
      return typeof operation === 'function' ? operation.bind(target) : operation;
    },
  });
}

export function createTransactionFacade(tx, hooks) {
  let number = 0;
  let bookingReads = Promise.resolve();
  let bookingDelegate;
  function enqueueBookingRead(action) {
    const result = bookingReads.then(action);
    // Query thất bại không làm hàng đợi bị kẹt ở trạng thái rejected.
    bookingReads = result.then(() => undefined, () => undefined);
    return result;
  }
  return new Proxy({}, {
    get(_target, key) {
      if (key === 'then') return undefined;
      if (key === 'constructor') return Object;
      if (typeof key === 'string' && /^on(Module|Application|BeforeApplication)/.test(key)) return undefined;
      if (key === '$connect' || key === '$disconnect') return async () => {};
      if (key === '$transaction') return async (callback) => {
        ensure(typeof callback === 'function', 'Harness chỉ hỗ trợ $transaction(callback).');
        const name = `http_operation_${++number}`;
        await tx.$executeRawUnsafe(`SAVEPOINT ${name}`);
        try {
          if (hooks.beforeWrite) {
            const action = hooks.beforeWrite;
            hooks.beforeWrite = null;
            await action(tx);
          }
          const value = await callback(tx);
          await tx.$executeRawUnsafe(`RELEASE SAVEPOINT ${name}`);
          return value;
        } catch (error) {
          await tx.$executeRawUnsafe(`ROLLBACK TO SAVEPOINT ${name}`);
          await tx.$executeRawUnsafe(`RELEASE SAVEPOINT ${name}`);
          throw error;
        }
      };
      const value = tx[key];
      if (key === 'booking' && value && typeof value === 'object') {
        bookingDelegate ??= new Proxy(value, {
          get(delegate, method) {
            const operation = delegate[method];
            // findAll dùng Promise.all(findMany, count). Trong harness này,
            // hai query dùng cùng pg Client; chỉ bắt đầu query sau khi query trước xong.
            if (method === 'findMany' || method === 'count') {
              return (...args) => enqueueBookingRead(() => operation.apply(delegate, args));
            }
            return typeof operation === 'function' ? operation.bind(delegate) : operation;
          },
        });
        return bookingDelegate;
      }
      return typeof value === 'function' ? value.bind(tx) : value;
    },
  });
}

class RollbackAll extends Error {}

async function main() {
  ensure(process.env.NODE_ENV !== 'production', 'Chỉ chạy trên DB phát triển/kiểm thử.');
  for (const name of ['DATABASE_URL', 'JWT_ACCESS_SECRET']) ensure(process.env[name], `Thiếu ${name} trong .env.`);
  const PrismaService = await loadBuilt('prisma/prisma.service.js', 'PrismaService');
  const PrismaClient = await loadBuilt('generated/prisma/client.js', 'PrismaClient');
  const AuthModule = await loadBuilt('auth/auth.module.js', 'AuthModule');
  const HotelAccessService = await loadBuilt('hotel-access/hotel-access.service.js', 'HotelAccessService');
  const BookingManagementService = await loadBuilt('bookings/booking-management.service.js', 'BookingManagementService');
  const BookingManagementController = await loadBuilt('bookings/booking-management.controller.js', 'BookingManagementController');
  const sqlMetrics = {};
  const prisma = new PrismaClient({ adapter: createSerializedAdapterFactory(
    new PrismaPg({ connectionString: process.env.DATABASE_URL }), sqlMetrics,
  ) });
  console.log('Harness v3: SQL queryRaw/executeRaw được xếp hàng tại Prisma adapter.');
  const runId = randomUUID().replaceAll('-', '').slice(0, 16);
  const prefix = `HTTP-${runId}`;
  const fixtureIds = { users: [], partners: [], hotels: [], types: [], rooms: [], bookings: [], payments: [] };
  let passed = 0;
  let rolledBack = false;
  let app;

  const check = async (name, action) => {
    await action();
    passed++;
    console.log(`PASS: ${name}`);
  };
  try {
    await prisma.$connect();
    // Chỉ đọc tài khoản/địa điểm seed làm mẫu; không sửa quyền hoặc dữ liệu seed.
    const configs = [
      ['ADMIN', 'ADMIN', 'SEED_ADMIN'], ['CUSTOMER', 'CUSTOMER', 'SEED_CUSTOMER'],
      ['STAFF A', 'STAFF', 'SEED_STAFF_A'], ['STAFF B', 'STAFF', 'SEED_STAFF_B'],
    ];
    const originals = [];
    for (const [label, role, envPrefix] of configs) {
      const email = process.env[`${envPrefix}_EMAIL`]?.trim();
      const password = process.env[`${envPrefix}_PASSWORD`];
      ensure(email && password, `Thiếu ${envPrefix}_EMAIL/PASSWORD.`);
      const user = await prisma.user.findUnique({ where: { email } });
      ensure(user && user.role === role && user.status === 'ACTIVE', `Tài khoản seed ${label} không đúng role/ACTIVE.`);
      secrets.add(user.passwordHash);
      originals.push({ label, role, password, passwordHash: user.passwordHash });
    }
    const prototypeHotel = await prisma.hotel.findUnique({ where: { slug: 'smart-hotel-saigon' } });
    ensure(prototypeHotel, 'Thiếu hotel seed smart-hotel-saigon làm mẫu địa điểm.');

    try {
      await prisma.$transaction(async (tx) => {
        const actors = new Map();
        for (const [index, original] of originals.entries()) {
          const user = await tx.user.create({ data: {
            email: `http-${runId}-${index}@smarthotel.local`,
            passwordHash: original.passwordHash,
            fullName: `HTTP TEST ${original.label}`,
            role: original.role, status: 'ACTIVE',
          } });
          fixtureIds.users.push(user.id);
          actors.set(original.label, { ...original, user, token: null });
        }
        const admin = actors.get('ADMIN').user;
        const customer = actors.get('CUSTOMER').user;
        const todayString = new Intl.DateTimeFormat('en-CA', {
          timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit',
        }).format(new Date());
        const today = new Date(`${todayString}T00:00:00.000Z`);
        const checkout = new Date(today.getTime() + 2 * 86400000);
        const hotels = {};
        for (const letter of ['A', 'B']) {
          const partner = await tx.partner.create({ data: {
            code: `${prefix}-${letter}`, name: `HTTP TEST Partner ${letter}`,
            email: `partner-${runId}-${letter.toLowerCase()}@smarthotel.local`, phone: '0900000000',
            status: 'APPROVED', approvedById: admin.id, approvedAt: new Date(), commissionRate: '10',
          } });
          fixtureIds.partners.push(partner.id);
          const hotel = await tx.hotel.create({ data: {
            partnerId: partner.id, name: `HTTP TEST Hotel ${letter}`, slug: `http-${runId}-${letter.toLowerCase()}`,
            provinceCode: prototypeHotel.provinceCode, districtCode: prototypeHotel.districtCode,
            addressLine: 'Địa chỉ fixture HTTP test',
            checkInTime: prototypeHotel.checkInTime, checkOutTime: prototypeHotel.checkOutTime, status: 'ACTIVE',
          } });
          fixtureIds.hotels.push(hotel.id);
          const staff = actors.get(`STAFF ${letter}`).user;
          const member = await tx.partnerMember.create({ data: { partnerId: partner.id, userId: staff.id, role: 'STAFF', isActive: true } });
          const assignment = await tx.hotelStaff.create({ data: { hotelId: hotel.id, userId: staff.id, isActive: true } });
          const type = await tx.roomType.create({ data: {
            hotelId: hotel.id, name: 'HTTP TEST Room Type', slug: 'http-test-room',
            basePrice: '50000', maxAdults: 2, maxChildren: 0, bedType: 'QUEEN', isActive: true,
          } });
          fixtureIds.types.push(type.id);
          const room = await tx.room.create({ data: { hotelId: hotel.id, roomTypeId: type.id, roomNumber: 'HTTP-101', status: 'AVAILABLE', isActive: true } });
          fixtureIds.rooms.push(room.id);
          const booking = await tx.booking.create({ data: {
            code: `${prefix}-${letter}`, userId: customer.id, hotelId: hotel.id,
            checkIn: today, checkOut: checkout, adults: 1, children: 0,
            guestName: 'HTTP TEST Guest', guestEmail: customer.email, guestPhone: '0900000000',
            nights: 2, subtotal: '100000', totalAmount: '100000', currency: 'VND',
            status: 'CONFIRMED', confirmedAt: new Date(),
          } });
          fixtureIds.bookings.push(booking.id);
          await tx.bookingDetail.create({ data: {
            bookingId: booking.id, hotelId: hotel.id, roomId: room.id, roomTypeId: type.id,
            adults: 1, children: 0, pricePerNight: '50000', subtotal: '100000',
          } });
          const payment = await tx.payment.create({ data: {
            bookingId: booking.id, idempotencyKey: `${prefix}-${letter}-cash`,
            method: 'CASH', status: 'PENDING', amount: '100000', currency: 'VND',
          } });
          fixtureIds.payments.push(payment.id);
          hotels[letter] = { partner, hotel, member, assignment, room, booking, payment };
        }

        const hooks = { beforeWrite: null };
        const facade = createTransactionFacade(tx, hooks);
        const accessService = new HotelAccessService(facade);
        const management = new BookingManagementService(
          facade,
          accessService,
          new CommissionService(),
        );
        const moduleRef = await Test.createTestingModule({
          imports: [ConfigModule.forRoot({ isGlobal: true }), AuthModule],
          controllers: [BookingManagementController],
          providers: [
            { provide: PrismaService, useValue: facade },
            { provide: HotelAccessService, useValue: accessService },
            { provide: BookingManagementService, useValue: management },
          ],
        }).overrideProvider(PrismaService).useValue(facade).compile();
        app = moduleRef.createNestApplication({ logger: false });
        app.setGlobalPrefix('api');
        app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
        await app.listen(0, '127.0.0.1');
        const address = app.getHttpServer().address();
        const baseUrl = `http://127.0.0.1:${address.port}/api`;

        async function request(route, { actor, method = 'GET', body } = {}) {
          const token = actor ? actors.get(actor).token : null;
          const response = await fetch(`${baseUrl}${route}`, {
            method, headers: {
              Accept: 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}),
              ...(body ? { 'Content-Type': 'application/json' } : {}),
            }, body: body ? JSON.stringify(body) : undefined, redirect: 'error', signal: AbortSignal.timeout(15000),
          });
          const data = await response.json();
          return { status: response.status, data };
        }
        const expectStatus = (response, expected) => assert.equal(response.status, expected, `HTTP mong đợi ${expected}`);
        const endpoint = (letter, operation) => `/management/bookings/${hotels[letter].booking.id}/${operation}`;
        const listRoute = (hotelId) => `/management/bookings?${new URLSearchParams({
          page: '1', limit: '20', search: prefix, ...(hotelId ? { hotelId } : {}),
        })}`;
        async function snapshot() {
          const value = {
            bookings: await tx.booking.findMany({ where: { id: { in: fixtureIds.bookings } }, orderBy: { id: 'asc' } }),
            payments: await tx.payment.findMany({ where: { id: { in: fixtureIds.payments } }, orderBy: { id: 'asc' } }),
            rooms: await tx.room.findMany({ where: { id: { in: fixtureIds.rooms } }, orderBy: { id: 'asc' } }),
            notifications: await tx.notification.count({ where: { userId: customer.id } }),
            outbox: await tx.outboxEvent.count({ where: { aggregateId: { in: [...fixtureIds.bookings, ...fixtureIds.payments] } } }),
          };
          return JSON.parse(JSON.stringify(value));
        }
        async function denied(route, actor, status, method = 'PATCH') {
          const before = await snapshot();
          expectStatus(await request(route, { actor, method }), status);
          assert.deepEqual(await snapshot(), before, 'Request bị từ chối đã sửa booking/payment/room hoặc tạo notification/outbox.');
        }
        let scenarioNumber = 0;
        async function scenario(action) {
          const name = `http_scenario_${++scenarioNumber}`;
          await tx.$executeRawUnsafe(`SAVEPOINT ${name}`);
          try { await action(); }
          finally {
            hooks.beforeWrite = null;
            await tx.$executeRawUnsafe(`ROLLBACK TO SAVEPOINT ${name}`);
            await tx.$executeRawUnsafe(`RELEASE SAVEPOINT ${name}`);
          }
        }
        async function ready(operation) {
          const checkingOut = operation === 'check-out';
          await tx.booking.update({ where: { id: hotels.A.booking.id }, data: {
            status: checkingOut ? 'CHECKED_IN' : 'CONFIRMED',
            checkedInAt: checkingOut ? new Date() : null, checkedOutAt: null,
          } });
          await tx.payment.update({ where: { id: hotels.A.payment.id }, data: {
            status: operation === 'payment/cash/complete' ? 'PENDING' : 'SUCCESS',
            paidAt: operation === 'payment/cash/complete' ? null : new Date(),
          } });
          await tx.room.update({ where: { id: hotels.A.room.id }, data: { status: checkingOut ? 'OCCUPIED' : 'AVAILABLE' } });
        }

        for (const [label, actor] of actors) {
          await check(`${label}: login bằng AuthModule thật`, async () => {
            const result = await request('/auth/login', { method: 'POST', body: { email: actor.user.email, password: actor.password } });
            expectStatus(result, 200);
            ensure(typeof result.data.accessToken === 'string', 'Login thiếu accessToken.');
            actor.token = result.data.accessToken;
            secrets.add(actor.token);
            assert.equal(result.data.user.id, actor.user.id);
            assert.equal(result.data.user.role, actor.role);
          });
        }
        await check('Không JWT không đọc được danh sách quản lý (401)', () => denied(listRoute(), null, 401, 'GET'));
        await check('CUSTOMER không đọc được danh sách quản lý (403)', () => denied(listRoute(), 'CUSTOMER', 403, 'GET'));
        for (const label of ['ADMIN', 'STAFF A', 'STAFF B']) {
          await check(`${label}: danh sách và meta.total đúng phạm vi`, async () => {
            const result = await request(listRoute(), { actor: label });
            expectStatus(result, 200);
            const expected = label === 'ADMIN' ? fixtureIds.bookings : [hotels[label.at(-1)].booking.id];
            assert.deepEqual(result.data.data.map((row) => row.id).sort(), [...expected].sort());
            assert.equal(result.data.meta.total, expected.length);
          });
        }
        for (const letter of ['A', 'B']) {
          const other = letter === 'A' ? 'B' : 'A';
          await check(`STAFF ${letter}: lọc hotel ngoài quyền bị chặn trước maintenance (403)`, () => denied(listRoute(hotels[other].hotel.id), `STAFF ${letter}`, 403, 'GET'));
          await check(`STAFF ${letter}: đọc booking riêng (200)`, async () => {
            const result = await request(`/management/bookings/${hotels[letter].booking.id}`, { actor: `STAFF ${letter}` });
            expectStatus(result, 200); assert.equal(result.data.hotel.id, hotels[letter].hotel.id);
          });
          await check(`STAFF ${letter}: booking tenant khác bị ẩn (404)`, () => denied(`/management/bookings/${hotels[other].booking.id}`, `STAFF ${letter}`, 404, 'GET'));
          await check(`ADMIN đọc booking ${letter} (200)`, async () => {
            const result = await request(`/management/bookings/${hotels[letter].booking.id}`, { actor: 'ADMIN' });
            expectStatus(result, 200); assert.equal(result.data.id, hotels[letter].booking.id);
          });
        }
        const operations = ['payment/cash/complete', 'check-in', 'check-out'];
        for (const operation of operations) {
          for (const actor of [null, 'ADMIN', 'CUSTOMER']) {
            await check(`${operation}: ${actor || 'không JWT'} bị chặn và không ghi dữ liệu`, () => denied(endpoint('A', operation), actor, actor ? 403 : 401));
          }
          for (const letter of ['A', 'B']) {
            const other = letter === 'A' ? 'B' : 'A';
            await check(`${operation}: STAFF ${letter} không thao tác booking ${other} (404)`, () => denied(endpoint(other, operation), `STAFF ${letter}`, 404));
          }
          for (const kind of ['membership', 'assignment', 'partner']) {
            await check(`${operation}: ${kind} bị thu hồi giữa precheck và transaction (403), không ghi`, () => scenario(async () => {
              await ready(operation);
              let invoked = false;
              hooks.beforeWrite = async (client) => {
                invoked = true;
                if (kind === 'membership') await client.partnerMember.update({ where: { id: hotels.A.member.id }, data: { isActive: false } });
                if (kind === 'assignment') await client.hotelStaff.update({ where: { id: hotels.A.assignment.id }, data: { isActive: false } });
                if (kind === 'partner') await client.partner.update({ where: { id: hotels.A.partner.id }, data: { status: 'SUSPENDED' } });
              };
              await denied(endpoint('A', operation), 'STAFF A', 403);
              assert.equal(invoked, true, 'Service không mở transaction ghi như dự kiến.');
              assert.equal(hooks.beforeWrite, null);
            }));
          }
          await check(`${operation}: conflict trong transaction rollback mọi thay đổi (409)`, () => scenario(async () => {
            await ready(operation);
            let invoked = false;
            hooks.beforeWrite = async (client) => {
              invoked = true;
              if (operation === 'payment/cash/complete') {
                await client.payment.update({ where: { id: hotels.A.payment.id }, data: { status: 'FAILED' } });
              } else if (operation === 'check-in') {
                // Service cập nhật booking trước, rồi CAS room thất bại.
                await client.room.update({ where: { id: hotels.A.room.id }, data: { status: 'CLEANING' } });
              } else {
                await client.booking.update({ where: { id: hotels.A.booking.id }, data: { status: 'CANCELLED' } });
              }
            };
            await denied(endpoint('A', operation), 'STAFF A', 409);
            assert.equal(invoked, true);
          }));
        }

        async function rightsDenied() {
          const result = await request(listRoute(), { actor: 'STAFF A' });
          expectStatus(result, 200); assert.deepEqual(result.data.data, []); assert.equal(result.data.meta.total, 0);
          await denied(`/management/bookings/${hotels.A.booking.id}`, 'STAFF A', 404, 'GET');
          for (const operation of operations) await denied(endpoint('A', operation), 'STAFF A', 404);
          const other = await request(listRoute(), { actor: 'STAFF B' });
          expectStatus(other, 200); assert.deepEqual(other.data.data.map((row) => row.id), [hotels.B.booking.id]);
          expectStatus(await request(`/management/bookings/${hotels.A.booking.id}`, { actor: 'ADMIN' }), 200);
        }
        for (const status of ['PENDING', 'REJECTED', 'SUSPENDED', 'INACTIVE']) {
          await check(`Partner ${status}: JWT cũ không cấp quyền tenant, ADMIN/B vẫn đọc được`, () => scenario(async () => {
            await tx.partner.update({ where: { id: hotels.A.partner.id }, data: { status } });
            await rightsDenied();
          }));
        }
        for (const kind of ['membership', 'assignment']) {
          await check(`${kind} bị thu hồi: JWT cũ mất quyền đọc và vận hành`, () => scenario(async () => {
            if (kind === 'membership') await tx.partnerMember.update({ where: { id: hotels.A.member.id }, data: { isActive: false } });
            else await tx.hotelStaff.update({ where: { id: hotels.A.assignment.id }, data: { isActive: false } });
            await rightsDenied();
          }));
        }
        await check('Có assignment B nhưng không có membership B vẫn bị chặn', () => scenario(async () => {
          await tx.hotelStaff.create({ data: { hotelId: hotels.B.hotel.id, userId: actors.get('STAFF A').user.id, isActive: true } });
          await denied(`/management/bookings/${hotels.B.booking.id}`, 'STAFF A', 404, 'GET');
          for (const operation of operations) await denied(endpoint('B', operation), 'STAFF A', 404);
        }));
        await check('Hotel không có Partner bị chặn qua HTTP', () => scenario(async () => {
          await tx.hotel.update({ where: { id: hotels.A.hotel.id }, data: { partnerId: null } });
          await rightsDenied();
        }));
        await check('User BANNED: JWT cũ bị JwtStrategy từ chối 401', () => scenario(async () => {
          await tx.user.update({ where: { id: actors.get('STAFF A').user.id }, data: { status: 'BANNED' } });
          expectStatus(await request('/auth/me', { actor: 'STAFF A' }), 401);
          await denied(listRoute(), 'STAFF A', 401, 'GET');
          for (const operation of operations) await denied(endpoint('A', operation), 'STAFF A', 401);
        }));
        await check('User đổi thành CUSTOMER: JWT cũ lấy role mới từ DB', () => scenario(async () => {
          await tx.user.update({ where: { id: actors.get('STAFF A').user.id }, data: { role: 'CUSTOMER' } });
          const me = await request('/auth/me', { actor: 'STAFF A' });
          expectStatus(me, 200); assert.equal(me.data.role, 'CUSTOMER');
          await denied(listRoute(), 'STAFF A', 403, 'GET');
          for (const operation of operations) await denied(endpoint('A', operation), 'STAFF A', 403);
        }));

        for (const letter of ['A', 'B']) {
          const item = hotels[letter];
          const actor = `STAFF ${letter}`;
          const states = [
            ['payment/cash/complete', 'CONFIRMED', 'SUCCESS', 'AVAILABLE'],
            ['check-in', 'CHECKED_IN', 'SUCCESS', 'OCCUPIED'],
            ['check-out', 'CHECKED_OUT', 'SUCCESS', 'CLEANING'],
          ];
          for (const [operation, bookingStatus, paymentStatus, roomStatus] of states) {
            await check(`${actor}: ${operation} thành công, trạng thái/notification/outbox đúng`, async () => {
              const before = await snapshot();
              const response = await request(endpoint(letter, operation), { actor, method: 'PATCH' });
              expectStatus(response, 200);
              if (operation === 'payment/cash/complete') {
                assert.equal(response.data.payment.id, item.payment.id);
                assert.equal(response.data.payment.status, 'SUCCESS');
                assert.equal(response.data.payment.amount, '100000');
              } else {
                assert.equal(response.data.booking.id, item.booking.id);
                assert.equal(response.data.booking.status, bookingStatus);
                assert.equal(response.data.booking.rooms[0].id, item.room.id);
                assert.equal(response.data.booking.room.id, item.room.id);
              }
              assert.equal((await tx.booking.findUniqueOrThrow({ where: { id: item.booking.id } })).status, bookingStatus);
              assert.equal((await tx.payment.findUniqueOrThrow({ where: { id: item.payment.id } })).status, paymentStatus);
              assert.equal((await tx.room.findUniqueOrThrow({ where: { id: item.room.id } })).status, roomStatus);
              const eventType = operation === 'payment/cash/complete' ? 'payment.success' :
                operation === 'check-in' ? 'booking.checked_in' : 'booking.checked_out';
              const aggregateId = operation === 'payment/cash/complete' ? item.payment.id : item.booking.id;
              const events = await tx.outboxEvent.findMany({ where: { aggregateId, eventType } });
              assert.equal(events.length, 1);
              assert.equal(events[0].payload.bookingId, item.booking.id);
              assert.equal(events[0].payload.userId, customer.id);
              const after = await snapshot();
              assert.equal(after.notifications, before.notifications + 1);
              assert.equal(after.outbox, before.outbox + 1);
            });
            await check(`${actor}: gọi lại ${operation} không ghi hoặc phát sinh sự kiện trùng`, async () => {
              const before = await snapshot();
              expectStatus(await request(endpoint(letter, operation), { actor, method: 'PATCH' }), 200);
              assert.deepEqual(await snapshot(), before);
            });
          }
        }
        ensure(hooks.beforeWrite === null, 'Còn hook chưa chạy.');
        await app.close(); app = null;
        throw new RollbackAll();
      }, { maxWait: 10000, timeout: 600000, isolationLevel: 'ReadCommitted' });
    } catch (error) {
      if (!(error instanceof RollbackAll)) throw error;
      rolledBack = true;
    }
    await check('Outer transaction rollback: không còn các row fixture HTTP', async () => {
      for (const [model, key] of [['user', 'users'], ['partner', 'partners'], ['hotel', 'hotels'],
        ['roomType', 'types'], ['room', 'rooms'], ['booking', 'bookings'], ['payment', 'payments']]) {
        assert.equal(await prisma[model].count({ where: { id: { in: fixtureIds[key] } } }), 0, `Fixture ${model} chưa rollback.`);
      }
      assert.equal(await prisma.bookingDetail.count({ where: { bookingId: { in: fixtureIds.bookings } } }), 0);
      assert.equal(await prisma.notification.count({ where: { userId: { in: fixtureIds.users } } }), 0);
      assert.equal(await prisma.outboxEvent.count({ where: { aggregateId: { in: [...fixtureIds.bookings, ...fixtureIds.payments] } } }), 0);
    });
    ensure(sqlMetrics.sqlCalls > 0 && sqlMetrics.maxConcurrentPerConnection === 1,
      'SQL queue chưa được sử dụng đúng trong harness.');
    console.log(`SQL queue: ${sqlMetrics.sqlCalls} calls; tối đa ${sqlMetrics.maxConcurrentPerConnection} query đang thực thi trên mỗi connection.`);
    console.log(`Hoàn tất ${passed} scenario HTTP/Nest/PostgreSQL; fixture đã rollback.`);
    console.log('Dùng app kiểm thử và Prisma transaction facade; chưa test server AppModule đang chạy, commit hoặc worker/concurrency.');
  } finally {
    if (app) await app.close();
    await prisma.$disconnect();
    if (!rolledBack) console.log('Bài test chưa hoàn tất. Outer transaction được rollback khi callback lỗi; không báo PASS toàn bộ.');
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(`FAIL: ${safeMessage(error)}`);
    process.exitCode = 1;
  });
}