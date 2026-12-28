import 'reflect-metadata';
import test from 'node:test';
import assert from 'node:assert/strict';
import { PartnersService } from '../dist/partners/partners.service.js';
import { PartnersController } from '../dist/partners/partners.controller.js';
import { Prisma } from '../dist/generated/prisma/client.js';

const customer = { id: 'customer', role: 'CUSTOMER' };
const admin = { id: 'admin', role: 'ADMIN' };
const staff = { id: 'staff', role: 'STAFF' };
const outsider = { id: 'other', role: 'CUSTOMER' };
const dto = { name: 'Khách sạn kiểm thử', email: 'demo@example.com', phone: '0901234567' };

function fixture() {
  const users = Object.fromEntries([customer, admin, staff, outsider].map(
    u => [u.id, { ...u, status: 'ACTIVE', tokenVersion: 3 }]));
  let partner = null, memberId = null;
  const audits = [], updates = [];
  const tx = {
    user: {
      findUnique: async ({where}) => users[where.id],
      updateMany: async ({where, data}) => {
        const row = users[where.id];
        if (!row || row.role !== where.role || row.status !== where.status) return {count: 0};
        updates.push({where, data});
        row.role = data.role;
        row.tokenVersion += data.tokenVersion?.increment ?? 0;
        return {count: 1};
      }
    },
    partnerMember: {
      findFirst: async ({where}) => partner?.status === 'PENDING' &&
        memberId === where.userId && where.partnerId?.not !== partner.id ? {id: 'member'} : null,
      findMany: async ({where}) => partner?.id === where.partnerId ? [{user: {...users[memberId]}}] : []
    },
    partner: {
      create: async ({data}) => {
        const {members, ...rest} = data;
        memberId = members.create.userId;
        partner = {id: 'partner', approvedById: null, approvedAt: null, rejectionReason: null, ...rest};
        return {...partner};
      },
      findFirst: async ({where}) => partner?.id === where.id && memberId === where.members.some.userId ? {...partner} : null,
      findUnique: async ({where}) => partner?.id === where.id ? {...partner} : null,
      findUniqueOrThrow: async ({where}) => {
        assert.equal(where.id, partner.id); return {...partner};
      },
      updateMany: async ({where, data}) => {
        if (partner?.id !== where.id || partner.status !== where.status) return {count: 0};
        partner = {...partner, ...data};
        return {count: 1};
      }
    },
    auditLog: {create: async ({data}) => audits.push(data)}
  };
  const service = new PartnersService({...tx, $transaction: async (fn, opts) => {
    assert.equal(opts.isolationLevel, Prisma.TransactionIsolationLevel.Serializable);
    return fn(tx);
  }});
  return {service, users, updates, audits, current: () => partner};
}

test('API: CUSTOMER and STAFF can submit; ADMIN alone can approve/reject', () => {
  const roles = name => Reflect.getMetadata('roles', PartnersController.prototype[name]);
  for (const name of ['apply', 'resubmit', 'mine', 'detail']) assert.deepEqual(roles(name), ['CUSTOMER','STAFF']);
  for (const name of ['approve', 'reject', 'suspend', 'reactivate', 'commission', 'list', 'adminDetail']) assert.deepEqual(roles(name), ['ADMIN']);
});

test('Customer application stays pending and does not change user or token', async () => {
  const f = fixture();
  const result = await f.service.apply(customer, dto);
  assert.equal(result.partner.status, 'PENDING');
  assert.equal(f.users.customer.role, 'CUSTOMER');
  assert.equal(f.users.customer.tokenVersion, 3);
  assert.equal(f.updates.length, 0);
  assert.equal(f.audits[0].action, 'PARTNER_APPLICATION_CREATED');
  await assert.rejects(f.service.apply(customer, dto), {status: 409});
});

test('Customer cannot approve or reject their own application', async () => {
  const f = fixture();
  await f.service.apply(customer, dto);
  await assert.rejects(f.service.approve(customer, 'partner', {}), {status: 403});
  await assert.rejects(f.service.reject(customer, 'partner', {reason: 'Không hợp lệ'}), {status: 403});
  assert.equal(f.current().status, 'PENDING');
  assert.equal(f.updates.length, 0);
});

test('Other customer cannot view or edit application', async () => {
  const f = fixture();
  await f.service.apply(customer, dto);
  await assert.rejects(f.service.findOneForMember(outsider, 'partner'), {status: 404});
  await assert.rejects(f.service.resubmit(outsider, 'partner', dto), {status: 404});
});

test('Reject retains CUSTOMER; own resubmit returns PENDING; then admin promotes', async () => {
  const f = fixture();
  await f.service.apply(customer, dto);
  await f.service.reject(admin, 'partner', {reason: 'Thiếu giấy phép'});
  assert.equal(f.current().status, 'REJECTED');
  assert.equal(f.users.customer.role, 'CUSTOMER');
  assert.equal(f.updates.length, 0);
  await f.service.resubmit(customer, 'partner', {...dto, name: 'Khách sạn cập nhật'});
  assert.equal(f.current().status, 'PENDING');
  assert.equal(f.current().rejectionReason, null);
  await f.service.approve(admin, 'partner', {commissionRate: 10});
  assert.equal(f.current().status, 'APPROVED');
  assert.equal(f.current().approvedById, 'admin');
  assert.equal(f.users.customer.role, 'STAFF');
  assert.equal(f.users.customer.tokenVersion, 4);
  assert.equal(f.users.other.role, 'CUSTOMER');
  assert.equal(f.users.staff.tokenVersion, 3);
  assert.equal(f.updates.length, 1);
  assert.ok(f.audits.some(a => a.action === 'PARTNER_MEMBER_ROLE_PROMOTED'));
  await f.service.approve(admin, 'partner', {});
  assert.equal(f.updates.length, 1);
});

test('Existing STAFF can still submit and approve without changing their token', async () => {
  const f = fixture();
  await f.service.apply(staff, dto);
  await f.service.approve(admin, 'partner', {});
  assert.equal(f.current().status, 'APPROVED');
  assert.equal(f.users.staff.role, 'STAFF');
  assert.equal(f.users.staff.tokenVersion, 3);
  assert.equal(f.updates.length, 0);
});

test('Blocked customer cannot apply or be promoted', async () => {
  const f = fixture();
  f.users.customer.status = 'BLOCKED';
  await assert.rejects(f.service.apply(customer, dto), {status: 403});
  f.users.customer.status = 'ACTIVE';
  await f.service.apply(customer, dto);
  f.users.customer.status = 'BLOCKED';
  await assert.rejects(f.service.approve(admin, 'partner', {}), {status: 409});
  assert.equal(f.current().status, 'PENDING');
  assert.equal(f.updates.length, 0);
});
