import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';

// Chỉ POST /auth/login và GET các endpoint đã có trong source được cung cấp.
// Không in mật khẩu, accessToken hoặc response body ra console.
function requireCondition(condition, message) {
  if (!condition) throw new Error(message);
}

function validateBaseUrl(value) {
  const url = new URL(value);
  requireCondition(
    ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname),
    'API_TEST_BASE_URL phải trỏ đến backend local (localhost/127.0.0.1/::1).',
  );
  requireCondition(
    ['http:', 'https:'].includes(url.protocol) &&
      !url.username && !url.password && !url.search && !url.hash,
    'API_TEST_BASE_URL không được chứa credentials, query hoặc fragment.',
  );
  requireCondition(url.pathname.replace(/\/$/, '') === '/api',
    'API_TEST_BASE_URL phải có tiền tố /api theo main.ts hiện tại.');
  return url.href.replace(/\/$/, '');
}

function decodePayload(token) {
  const parts = token.split('.');
  requireCondition(parts.length === 3 && parts.every(Boolean),
    'Login chưa trả JWT có đủ 3 phần.');
  try {
    return JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
  } catch {
    throw new Error('Payload JWT trả từ login không đọc được.');
  }
}

function assertNoSecrets(value) {
  if (!value || typeof value !== 'object') return;
  for (const [key, child] of Object.entries(value)) {
    requireCondition(!['password', 'passwordHash'].includes(key),
      'Response chứa trường mật khẩu.');
    assertNoSecrets(child);
  }
}

export async function runHttpChecks({ baseUrl, accounts, log = console.log }) {
  const api = validateBaseUrl(baseUrl);
  assert.deepEqual(accounts.map((account) => account.label),
    ['ADMIN', 'CUSTOMER', 'STAFF A', 'STAFF B']);
  const emails = new Set();
  for (const account of accounts) {
    requireCondition(typeof account.email === 'string' && account.email.trim(),
      `Thiếu email ${account.label} trong .env.`);
    requireCondition(typeof account.password === 'string' && account.password,
      `Thiếu mật khẩu ${account.label} trong .env.`);
    const email = account.email.trim().toLowerCase();
    requireCondition(!emails.has(email), 'Bốn email test phải khác nhau.');
    emails.add(email);
  }

  let passed = 0;
  let failed = 0;
  const sessions = new Map();

  async function request(path, { token, body } = {}) {
    let response;
    let raw;
    try {
      response = await fetch(`${api}${path}`, {
        method: body === undefined ? 'GET' : 'POST',
        headers: {
          Accept: 'application/json',
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        redirect: 'error',
        signal: AbortSignal.timeout(15000),
      });
      raw = await response.text();
    } catch {
      throw new Error(`Không gọi được ${path}; kiểm tra backend, cổng và timeout 15 giây.`);
    }
    let data;
    try {
      data = JSON.parse(raw);
    } catch {
      throw new Error(`${path}: HTTP ${response.status} nhưng response không phải JSON.`);
    }
    assertNoSecrets(data);
    return { status: response.status, data };
  }

  function statusIs(result, expected) {
    assert.equal(result.status, expected, `HTTP mong đợi ${expected}`);
  }

  async function check(name, action) {
    try {
      await action();
      passed++;
      log(`PASS: ${name}`);
      return true;
    } catch (error) {
      failed++;
      log(`FAIL: ${name} — ${error instanceof Error ? error.message : 'Lỗi không xác định'}`);
      return false;
    }
  }

  // Fail sớm nếu tài khoản/config sai; không tính các test phụ thuộc thành PASS.
  for (const account of accounts) {
    const success = await check(`${account.label} đăng nhập và nhận JWT đúng contract`, async () => {
      const result = await request('/auth/login', {
        body: { email: account.email, password: account.password },
      });
      statusIs(result, 200);
      const { user, accessToken, tokenType, expiresIn } = result.data;
      requireCondition(user && typeof user.id === 'string' && user.id,
        'Login thiếu user.id.');
      assert.equal(user.email, account.email.trim().toLowerCase());
      assert.equal(user.role, account.role);
      assert.equal(user.status, 'ACTIVE');
      assert.equal(tokenType, 'Bearer');
      assert.equal(expiresIn, 900);
      requireCondition(typeof accessToken === 'string' && accessToken,
        'Login thiếu accessToken.');
      const payload = decodePayload(accessToken);
      assert.equal(payload.sub, user.id);
      assert.equal(payload.email, user.email);
      assert.equal(payload.role, account.role);
      requireCondition(Number.isInteger(payload.iat) && Number.isInteger(payload.exp),
        'JWT thiếu iat/exp hợp lệ; kiểm tra cấu hình JwtModule.');
      requireCondition(payload.exp - payload.iat === expiresIn,
        'Thời hạn JWT thực tế không khớp expiresIn=900 trong AuthService.');
      requireCondition(payload.exp > Date.now() / 1000,
        'JWT vừa cấp đã hết hạn; kiểm tra đồng hồ/cấu hình JWT.');
      sessions.set(account.label, { user, token: accessToken });
    });
    if (!success) {
      log(`Dừng tại cấu hình đăng nhập: ${passed} PASS, ${failed} FAIL. Chưa chạy các test phụ thuộc.`);
      return { passed, failed, complete: false };
    }
  }

  for (const account of accounts) {
    const session = sessions.get(account.label);
    await check(`${account.label}: GET /auth/me nhận đúng actor`, async () => {
      const result = await request('/auth/me', { token: session.token });
      statusIs(result, 200);
      assert.equal(result.data.id, session.user.id);
      assert.equal(result.data.email, session.user.email);
      assert.equal(result.data.role, account.role);
    });
    await check(`${account.label}: quyền GET /auth/admin-check`, async () => {
      const result = await request('/auth/admin-check', { token: session.token });
      statusIs(result, account.role === 'ADMIN' ? 200 : 403);
      if (account.role === 'ADMIN') {
        assert.equal(result.data.user.id, session.user.id);
        assert.equal(result.data.user.role, 'ADMIN');
      }
    });
  }

  await check('Thiếu JWT: /auth/me trả 401', async () => {
    statusIs(await request('/auth/me'), 401);
  });
  await check('Thiếu JWT: /auth/admin-check trả 401', async () => {
    statusIs(await request('/auth/admin-check'), 401);
  });
  await check('JWT sai định dạng bị từ chối 401', async () => {
    statusIs(await request('/auth/me', { token: 'invalid-token' }), 401);
  });

  const staffSession = sessions.get('STAFF A');
  await check('Sửa chữ ký JWT bị từ chối 401', async () => {
    const parts = staffSession.token.split('.');
    parts[2] = (parts[2][0] === 'A' ? 'B' : 'A') + parts[2].slice(1);
    statusIs(await request('/auth/me', { token: parts.join('.') }), 401);
  });
  await check('Sửa payload STAFF thành ADMIN không vượt được chữ ký JWT', async () => {
    const parts = staffSession.token.split('.');
    const payload = { ...decodePayload(staffSession.token), role: 'ADMIN' };
    parts[1] = Buffer.from(JSON.stringify(payload)).toString('base64url');
    statusIs(await request('/auth/admin-check', { token: parts.join('.') }), 401);
  });

  const missingPaymentId = randomUUID();
  await check('Thiếu JWT: đọc payment trả 401', async () => {
    statusIs(await request(`/payments/${missingPaymentId}`), 401);
  });
  for (const account of accounts) {
    await check(`${account.label}: quyền đọc payment với UUID không tồn tại`, async () => {
      const result = await request(`/payments/${missingPaymentId}`, {
        token: sessions.get(account.label).token,
      });
      statusIs(result, account.role === 'CUSTOMER' ? 404 : 403);
      if (account.role === 'CUSTOMER') {
        assert.equal(result.data.message, 'Không tìm thấy giao dịch thanh toán');
      }
    });
  }
  await check('CUSTOMER: payment ID không phải UUID trả 400', async () => {
    statusIs(await request('/payments/not-a-uuid', {
      token: sessions.get('CUSTOMER').token,
    }), 400);
  });

  const customer = accounts.find((account) => account.role === 'CUSTOMER');
  await check('Đăng nhập sai mật khẩu trả 401', async () => {
    statusIs(await request('/auth/login', {
      body: { email: customer.email, password: `Wrong-${randomUUID()}` },
    }), 401);
  });
  await check('Login thiếu password bị ValidationPipe chặn 400', async () => {
    statusIs(await request('/auth/login', { body: { email: customer.email } }), 400);
  });
  await check('Client không được gửi thêm role vào LoginDto (400)', async () => {
    statusIs(await request('/auth/login', {
      body: { email: customer.email, password: customer.password, role: 'ADMIN' },
    }), 400);
  });

  log(`Hoàn tất HTTP: ${passed} PASS, ${failed} FAIL.`);
  log('Chưa kiểm tra HTTP quản lý booking, thu hồi quyền, payment của khách khác hoặc VNPay IPN.');
  return { passed, failed, complete: true };
}

async function main() {
  await import('dotenv/config');
  const config = [
    ['ADMIN', 'ADMIN', 'SEED_ADMIN'],
    ['CUSTOMER', 'CUSTOMER', 'SEED_CUSTOMER'],
    ['STAFF A', 'STAFF', 'SEED_STAFF_A'],
    ['STAFF B', 'STAFF', 'SEED_STAFF_B'],
  ];
  const accounts = config.map(([label, role, prefix]) => ({
    label, role,
    email: process.env[`${prefix}_EMAIL`],
    password: process.env[`${prefix}_PASSWORD`],
  }));
  const baseUrl = process.env.API_TEST_BASE_URL ||
    `http://localhost:${process.env.PORT || '3000'}/api`;
  const result = await runHttpChecks({ baseUrl, accounts });
  if (result.failed > 0 || !result.complete) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(() => {
    // Không in raw lỗi từ dependency vì có thể chứa cấu hình nhạy cảm.
    console.error('Không khởi chạy được bài test. Kiểm tra .env, dotenv và API_TEST_BASE_URL local có /api.');
    process.exitCode = 1;
  });
}