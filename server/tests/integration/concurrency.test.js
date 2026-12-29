import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import pg from 'pg';
import request from 'supertest';
import { io as createSocketClient } from 'socket.io-client';
import { runMigrations } from '../../src/db/migrate.js';
import { createApp } from '../../src/app.js';
import { initSocketServer } from '../../src/sockets/index.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
dotenv.config({ path: path.resolve(__dirname, '../../.env') });

const { Pool } = pg;

const DB_URL =
  process.env.TEST_DATABASE_URL ||
  process.env.DATABASE_URL ||
  'postgresql://livebook:livebook_dev_password@localhost:5432/livebook';

const TEST_ENV = {
  nodeEnv: 'test',
  port: 0,
  databaseUrl: DB_URL,
  jwtSecret: 'integration-test-secret-minimum-32-chars',
  jwtExpiresIn: '1h',
  clientOrigin: '*',
  holdTtlSeconds: 60,
  holdSweepIntervalMs: 5000,
  bcryptRounds: 4,
};

async function checkPostgresReachable() {
  const pool = new Pool({ connectionString: DB_URL, connectionTimeoutMillis: 2000 });
  try {
    await pool.query('SELECT 1');
    return pool;
  } catch {
    await pool.end().catch(() => {});
    return null;
  }
}

test('PostgreSQL concurrency, locking, hold-expiry, RBAC, IDOR, and Socket.io suite', async (t) => {
  const pool = await checkPostgresReachable();
  if (!pool) {
    t.skip(`PostgreSQL not reachable at ${DB_URL}; start postgres to run integration tests`);
    return;
  }

  await runMigrations(pool);
  await pool.query('TRUNCATE TABLE booking_seats, seat_holds, bookings, seats, events, users CASCADE');

  let io = null;
  const { app, services } = createApp({
    env: TEST_ENV,
    poolOverride: pool,
    getIo: () => io,
    enableRateLimit: false,
  });

  const httpServer = http.createServer(app);
  io = initSocketServer(httpServer, {
    clientOrigin: '*',
    jwtSecret: TEST_ENV.jwtSecret,
  });

  await new Promise((resolve) => httpServer.listen(0, resolve));
  const { port } = httpServer.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 1. Register two regular users and promote one admin directly in DB
    const u1Res = await request(app).post('/api/auth/register').send({
      name: 'Alice',
      email: 'alice@test.local',
      password: 'Password123!',
    });
    const u2Res = await request(app).post('/api/auth/register').send({
      name: 'Bob',
      email: 'bob@test.local',
      password: 'Password123!',
    });
    const adminReg = await request(app).post('/api/auth/register').send({
      name: 'Admin',
      email: 'admin@test.local',
      password: 'Password123!',
    });
    await pool.query("UPDATE users SET role = 'admin' WHERE id = $1", [adminReg.body.user.id]);

    const aliceToken = u1Res.body.token;
    const bobToken = u2Res.body.token;
    const adminToken = adminReg.body.token;

    // 2. Admin creates an event with 2x3 = 6 seats; regular user is rejected (403)
    const forbiddenEvt = await request(app)
      .post('/api/admin/events')
      .set('Authorization', `Bearer ${aliceToken}`)
      .send({
        title: 'Unauthorized Event',
        venue: 'Hall',
        startsAt: new Date(Date.now() + 86400000).toISOString(),
        ticketPriceCents: 3000,
        rowsCount: 2,
        colsCount: 3,
      });
    assert.equal(forbiddenEvt.status, 403);

    const createEvt = await request(app)
      .post('/api/admin/events')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        title: 'Concurrent Stress Test Show',
        description: 'Live DB row locking test',
        venue: 'Main Arena',
        category: 'Music',
        startsAt: new Date(Date.now() + 86400000).toISOString(),
        ticketPriceCents: 5000,
        rowsCount: 2,
        colsCount: 3,
      });
    assert.equal(createEvt.status, 201);
    const event = createEvt.body.event;
    const [seatA1, seatA2, seatA3, seatB1] = event.seats;

    // 3. Connect Socket.io listener to event room
    const socket = createSocketClient(baseUrl, {
      auth: { token: bobToken },
      transports: ['websocket'],
    });
    const socketUpdates = [];
    await new Promise((resolve) => {
      socket.on('connect', () => {
        socket.emit('event:join', event.id);
        resolve();
      });
    });
    socket.on('seats:updated', (payload) => {
      socketUpdates.push(payload);
    });

    // Small delay for room join
    await new Promise((r) => setTimeout(r, 80));

    // 4. Simultaneous hold race on Seat A1 (Alice vs Bob) -> strictly 1 succeeds, 1 gets 409
    const [holdA, holdB] = await Promise.all([
      request(app)
        .post('/api/holds')
        .set('Authorization', `Bearer ${aliceToken}`)
        .send({ eventId: event.id, seatIds: [seatA1.id], ttlSeconds: 30 }),
      request(app)
        .post('/api/holds')
        .set('Authorization', `Bearer ${bobToken}`)
        .send({ eventId: event.id, seatIds: [seatA1.id], ttlSeconds: 30 }),
    ]);

    const holdStatuses = [holdA.status, holdB.status].sort((a, b) => a - b);
    assert.deepEqual(holdStatuses, [201, 409]);

    const winnerToken = holdA.status === 201 ? aliceToken : bobToken;
    const loserToken = holdA.status === 201 ? bobToken : aliceToken;
    const winnerHold = (holdA.status === 201 ? holdA : holdB).body.holds[0];

    // Socket.io received the hold broadcast
    await new Promise((r) => setTimeout(r, 80));
    assert.ok(socketUpdates.some((u) => u.seats.some((s) => s.id === seatA1.id && s.status === 'held')));

    // IDOR check: loser cannot delete winner's hold
    const idorRelease = await request(app)
      .delete(`/api/holds/${winnerHold.id}`)
      .set('Authorization', `Bearer ${loserToken}`);
    assert.equal(idorRelease.status, 403);

    // Winner confirms booking; loser cannot book the same seat
    const confirmWin = await request(app)
      .post('/api/bookings')
      .set('Authorization', `Bearer ${winnerToken}`)
      .send({ eventId: event.id, seatIds: [seatA1.id], holdIds: [winnerHold.id] });
    assert.equal(confirmWin.status, 201);

    // IDOR check: loser cannot fetch winner's booking receipt
    const idorBooking = await request(app)
      .get(`/api/bookings/${confirmWin.body.booking.id}`)
      .set('Authorization', `Bearer ${loserToken}`);
    assert.equal(idorBooking.status, 403);

    // 5. Parallel direct booking race (5 concurrent requests for Seat A2) -> strictly 1 winner
    const raceResults = await Promise.all([
      request(app)
        .post('/api/bookings')
        .set('Authorization', `Bearer ${aliceToken}`)
        .send({ eventId: event.id, seatIds: [seatA2.id] }),
      request(app)
        .post('/api/bookings')
        .set('Authorization', `Bearer ${bobToken}`)
        .send({ eventId: event.id, seatIds: [seatA2.id] }),
      request(app)
        .post('/api/bookings')
        .set('Authorization', `Bearer ${aliceToken}`)
        .send({ eventId: event.id, seatIds: [seatA2.id] }),
      request(app)
        .post('/api/bookings')
        .set('Authorization', `Bearer ${bobToken}`)
        .send({ eventId: event.id, seatIds: [seatA2.id] }),
      request(app)
        .post('/api/bookings')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ eventId: event.id, seatIds: [seatA2.id] }),
    ]);

    const raceSuccesses = raceResults.filter((r) => r.status === 201);
    const raceConflicts = raceResults.filter((r) => r.status === 409);
    assert.equal(raceSuccesses.length, 1);
    assert.equal(raceConflicts.length, 4);

    // 6. Cross-order multi-seat booking ([A3, B1] vs [B1, A3]) -> deadlock-free, exactly 1 wins
    const [cross1, cross2] = await Promise.all([
      request(app)
        .post('/api/bookings')
        .set('Authorization', `Bearer ${aliceToken}`)
        .send({ eventId: event.id, seatIds: [seatA3.id, seatB1.id] }),
      request(app)
        .post('/api/bookings')
        .set('Authorization', `Bearer ${bobToken}`)
        .send({ eventId: event.id, seatIds: [seatB1.id, seatA3.id] }),
    ]);
    assert.deepEqual([cross1.status, cross2.status].sort((a, b) => a - b), [201, 409]);

    // 7. Timed hold expiry & concurrency-safe release test
    const seatB2 = event.seats[4];
    const holdRes = await request(app)
      .post('/api/holds')
      .set('Authorization', `Bearer ${aliceToken}`)
      .send({ eventId: event.id, seatIds: [seatB2.id], ttlSeconds: 10 });
    assert.equal(holdRes.status, 201);
    const expiringHoldId = holdRes.body.holds[0].id;

    // Backdate expires_at in DB to simulate expiry cleanly without sleeping 10s
    await pool.query("UPDATE seat_holds SET expires_at = NOW() - INTERVAL '5 seconds' WHERE id = $1", [
      expiringHoldId,
    ]);

    // Bob immediately acquires seat B2 via on-demand expiry before sweeper runs
    const bobHold = await request(app)
      .post('/api/holds')
      .set('Authorization', `Bearer ${bobToken}`)
      .send({ eventId: event.id, seatIds: [seatB2.id], ttlSeconds: 60 });
    assert.equal(bobHold.status, 201);

    // Running sweeper afterwards must NOT release Bob's newer active hold
    await services.holdService.releaseExpiredHolds();
    const afterSweepEvent = await request(app).get(`/api/events/${event.id}`);
    const b2After = afterSweepEvent.body.event.seats.find((s) => s.id === seatB2.id);
    assert.equal(b2After.status, 'held');
    assert.equal(b2After.heldByUserId, u2Res.body.user.id);

    socket.disconnect();
  } finally {
    io.close();
    httpServer.close();
    await pool.end();
  }
});
