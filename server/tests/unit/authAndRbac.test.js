import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { IncomingMessage } from 'node:http';
import { PassThrough } from 'node:stream';
import bcrypt from 'bcryptjs';
import { createApp } from '../../src/app.js';
import { signToken } from '../../src/services/authService.js';

const TEST_ENV = {
  nodeEnv: 'test',
  port: 4000,
  databaseUrl: '',
  jwtSecret: 'unit-test-secret-minimum-32-characters-long',
  jwtExpiresIn: '1h',
  clientOrigin: 'http://localhost:5173',
  holdTtlSeconds: 60,
  holdSweepIntervalMs: 5000,
  bcryptRounds: 4,
};

/**
 * Invokes an Express 4 app completely in-memory without binding a TCP port,
 * keeping unit tests runnable even inside strict port-restricted sandboxes.
 */
function invokeApp(app, { method = 'GET', url = '/', headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const fakeSocket = new PassThrough();
    fakeSocket.remoteAddress = '127.0.0.1';
    fakeSocket.encrypted = false;

    const req = new IncomingMessage(fakeSocket);
    const normalizedHeaders = {};
    for (const [k, v] of Object.entries(headers)) {
      normalizedHeaders[k.toLowerCase()] = v;
    }

    let payload = null;
    if (body !== undefined) {
      payload = Buffer.from(JSON.stringify(body), 'utf8');
      normalizedHeaders['content-type'] = 'application/json';
      normalizedHeaders['content-length'] = String(payload.length);
    }

    req.method = method;
    req.url = url;
    req.headers = normalizedHeaders;
    req.httpVersion = '1.1';
    req.httpVersionMajor = 1;
    req.httpVersionMinor = 1;

    const resHeaders = new Map();
    const chunks = [];
    const res = new EventEmitter();
    res.statusCode = 200;
    res.locals = {};
    res.headersSent = false;

    res.setHeader = (name, value) => {
      resHeaders.set(name.toLowerCase(), value);
    };
    res.getHeader = (name) => resHeaders.get(name.toLowerCase());
    res.getHeaders = () => Object.fromEntries(resHeaders.entries());
    res.hasHeader = (name) => resHeaders.has(name.toLowerCase());
    res.removeHeader = (name) => resHeaders.delete(name.toLowerCase());
    res.writeHead = (code, reasonOrHeaders, maybeHeaders) => {
      res.statusCode = code;
      const hdrs =
        typeof reasonOrHeaders === 'object' && reasonOrHeaders !== null
          ? reasonOrHeaders
          : maybeHeaders;
      if (hdrs) {
        for (const [k, v] of Object.entries(hdrs)) {
          res.setHeader(k, v);
        }
      }
      return res;
    };
    res.write = (chunk) => {
      if (chunk) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
      }
      return true;
    };
    res.end = (chunk) => {
      if (chunk) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
      }
      res.headersSent = true;
      const raw = Buffer.concat(chunks).toString('utf8');
      let parsedBody = raw;
      try {
        parsedBody = raw ? JSON.parse(raw) : {};
      } catch {
        // leave raw string if not JSON
      }
      res.emit('finish');
      resolve({
        status: res.statusCode,
        headers: res.getHeaders(),
        body: parsedBody,
      });
    };

    app.handle(req, res, (err) => {
      if (err) reject(err);
    });

    if (payload) {
      req.push(payload);
    }
    req.push(null);
  });
}

function createFakeUserPool() {
  const users = new Map();

  return {
    users,
    async query(sql, params = []) {
      const normalized = sql.replace(/\s+/g, ' ').trim();

      if (normalized.startsWith('INSERT INTO users')) {
        const [name, email, passwordHash] = params;
        for (const existing of users.values()) {
          if (existing.email === email) {
            const err = new Error('duplicate key');
            err.code = '23505';
            throw err;
          }
        }
        const id =
          users.size === 0
            ? '11111111-1111-4111-8111-111111111111'
            : '22222222-2222-4222-8222-222222222222';
        const row = {
          id,
          name,
          email,
          password_hash: passwordHash,
          role: 'user',
          created_at: new Date().toISOString(),
        };
        users.set(id, row);
        return { rowCount: 1, rows: [row] };
      }

      if (normalized.includes('FROM users WHERE email = $1')) {
        const email = params[0];
        const found = Array.from(users.values()).find((u) => u.email === email);
        return found ? { rowCount: 1, rows: [found] } : { rowCount: 0, rows: [] };
      }

      if (normalized.includes('FROM users WHERE id = $1')) {
        const found = users.get(params[0]);
        return found ? { rowCount: 1, rows: [found] } : { rowCount: 0, rows: [] };
      }

      if (normalized.includes('total_events')) {
        return {
          rowCount: 1,
          rows: [
            {
              total_events: 0,
              total_bookings: 0,
              total_revenue_cents: '0',
              booked_seats: 0,
              total_seats: 0,
              active_holds: 0,
            },
          ],
        };
      }

      if (normalized.includes('FROM events')) {
        return { rowCount: 0, rows: [] };
      }

      if (normalized.includes('FROM seat_holds')) {
        return { rowCount: 0, rows: [] };
      }

      return { rowCount: 0, rows: [] };
    },
  };
}

test('registration ignores mass-assigned role and omits password_hash from response', async () => {
  const pool = createFakeUserPool();
  const { app } = createApp({ env: TEST_ENV, poolOverride: pool, enableRateLimit: false });

  const res = await invokeApp(app, {
    method: 'POST',
    url: '/api/auth/register',
    body: {
      name: 'Maya Lin',
      email: 'maya@example.com',
      password: 'SecurePassword123!',
      role: 'admin',
    },
  });

  assert.equal(res.status, 201);
  assert.equal(res.body.user.role, 'user');
  assert.equal(res.body.user.email, 'maya@example.com');
  assert.equal(res.body.user.password_hash, undefined);
  assert.equal(res.body.user.passwordHash, undefined);
  assert.ok(typeof res.body.token === 'string' && res.body.token.length > 20);
});

test('login rejects invalid credentials with 401 and accepts valid password', async () => {
  const pool = createFakeUserPool();
  const passHash = await bcrypt.hash('ValidPass123!', 4);
  pool.users.set('11111111-1111-4111-8111-111111111111', {
    id: '11111111-1111-4111-8111-111111111111',
    name: 'Samir',
    email: 'samir@example.com',
    password_hash: passHash,
    role: 'user',
    created_at: new Date().toISOString(),
  });

  const { app } = createApp({ env: TEST_ENV, poolOverride: pool, enableRateLimit: false });

  const badRes = await invokeApp(app, {
    method: 'POST',
    url: '/api/auth/login',
    body: { email: 'samir@example.com', password: 'WrongPassword!' },
  });
  assert.equal(badRes.status, 401);

  const goodRes = await invokeApp(app, {
    method: 'POST',
    url: '/api/auth/login',
    body: { email: 'samir@example.com', password: 'ValidPass123!' },
  });
  assert.equal(goodRes.status, 200);
  assert.ok(goodRes.body.token);
});

test('RBAC middleware enforces 401 unauthenticated, 403 non-admin, and 200 admin', async () => {
  const pool = createFakeUserPool();
  const userId = '11111111-1111-4111-8111-111111111111';
  const adminId = '22222222-2222-4222-8222-222222222222';

  pool.users.set(userId, {
    id: userId,
    name: 'Normal User',
    email: 'user@example.com',
    password_hash: 'hash',
    role: 'user',
    created_at: new Date().toISOString(),
  });
  pool.users.set(adminId, {
    id: adminId,
    name: 'Admin User',
    email: 'admin@example.com',
    password_hash: 'hash',
    role: 'admin',
    created_at: new Date().toISOString(),
  });

  const { app } = createApp({ env: TEST_ENV, poolOverride: pool, enableRateLimit: false });
  const userToken = signToken(
    { id: userId, role: 'user' },
    { jwtSecret: TEST_ENV.jwtSecret, jwtExpiresIn: '1h' }
  );
  const adminToken = signToken(
    { id: adminId, role: 'admin' },
    { jwtSecret: TEST_ENV.jwtSecret, jwtExpiresIn: '1h' }
  );

  const noAuth = await invokeApp(app, { url: '/api/admin/overview' });
  assert.equal(noAuth.status, 401);

  const badToken = await invokeApp(app, {
    url: '/api/admin/overview',
    headers: { Authorization: 'Bearer tampered.jwt.token' },
  });
  assert.equal(badToken.status, 401);

  const userForbidden = await invokeApp(app, {
    url: '/api/admin/overview',
    headers: { Authorization: `Bearer ${userToken}` },
  });
  assert.equal(userForbidden.status, 403);

  const adminAllowed = await invokeApp(app, {
    url: '/api/admin/overview',
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  assert.equal(adminAllowed.status, 200);
});

test('SQL injection attempts on event and booking IDs return 400 INVALID_UUID', async () => {
  const pool = createFakeUserPool();
  const userId = '11111111-1111-4111-8111-111111111111';
  pool.users.set(userId, {
    id: userId,
    name: 'Tester',
    email: 'tester@example.com',
    password_hash: 'hash',
    role: 'user',
    created_at: new Date().toISOString(),
  });

  const { app } = createApp({ env: TEST_ENV, poolOverride: pool, enableRateLimit: false });
  const token = signToken(
    { id: userId, role: 'user' },
    { jwtSecret: TEST_ENV.jwtSecret, jwtExpiresIn: '1h' }
  );

  const sqliPaths = [
    "/api/events/'%20OR%20'1'='1",
    '/api/events/1;%20DROP%20TABLE%20events;--',
  ];

  for (const p of sqliPaths) {
    const res = await invokeApp(app, { url: p });
    assert.equal(res.status, 400);
    assert.equal(res.body.error.code, 'INVALID_UUID');
  }

  const bookingSqli = await invokeApp(app, {
    url: "/api/bookings/'%20UNION%20SELECT%20*%20FROM%20users--",
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.equal(bookingSqli.status, 400);
  assert.equal(bookingSqli.body.error.code, 'INVALID_UUID');
});
