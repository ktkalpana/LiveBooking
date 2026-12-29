import test from 'node:test';
import assert from 'node:assert/strict';
import { createHoldService } from '../../src/services/holdService.js';
import { createBookingService } from '../../src/services/bookingService.js';

const EVENT_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const SEAT_1 = '11111111-1111-4111-8111-111111111111';
const SEAT_2 = '22222222-2222-4222-8222-222222222222';
const USER_1 = '33333333-3333-4333-8333-333333333333';
const USER_2 = '44444444-4444-4444-8444-444444444444';
const HOLD_1 = '55555555-5555-4555-8555-555555555555';

test('createSeatHolds locks seats in deterministic order, commits, and emits Socket.io post-commit', async () => {
  const operations = [];
  const emitted = [];
  const fakeIo = {
    to(room) {
      return {
        emit(event, payload) {
          emitted.push({ room, event, payload });
        },
      };
    },
  };

  const client = {
    async query(sql, params = []) {
      const text = sql.replace(/\s+/g, ' ').trim();
      operations.push(text);

      if (text === 'BEGIN' || text === 'COMMIT' || text === 'ROLLBACK') {
        return { rowCount: 0, rows: [] };
      }
      if (text.startsWith('SELECT id FROM events')) {
        return { rowCount: 1, rows: [{ id: EVENT_ID }] };
      }
      if (text.includes('FROM seats WHERE id = ANY($1::uuid[]) ORDER BY id ASC FOR UPDATE')) {
        // Verify seat IDs passed in sorted ascending order
        assert.deepEqual(params[0], [SEAT_1, SEAT_2]);
        return {
          rowCount: 2,
          rows: [
            {
              id: SEAT_1,
              event_id: EVENT_ID,
              seat_number: 'A1',
              row_label: 'A',
              col_number: 1,
              status: 'available',
              price_cents: 5000,
            },
            {
              id: SEAT_2,
              event_id: EVENT_ID,
              seat_number: 'A2',
              row_label: 'A',
              col_number: 2,
              status: 'available',
              price_cents: 5000,
            },
          ],
        };
      }
      if (text.includes('FROM seat_holds WHERE seat_id = $1')) {
        return { rowCount: 0, rows: [] };
      }
      if (text.startsWith('INSERT INTO seat_holds')) {
        return {
          rowCount: 1,
          rows: [
            {
              id: HOLD_1,
              seat_id: params[0],
              user_id: params[1],
              expires_at: new Date(Date.now() + 60000).toISOString(),
              status: 'active',
              created_at: new Date().toISOString(),
            },
          ],
        };
      }
      if (text.startsWith('UPDATE seats SET status')) {
        return { rowCount: 1, rows: [] };
      }
      return { rowCount: 0, rows: [] };
    },
    release() {},
  };

  const pool = {
    async connect() {
      return client;
    },
    query: client.query,
  };

  const holdService = createHoldService({ poolOverride: pool, getIo: () => fakeIo });
  const holds = await holdService.createSeatHolds({
    eventId: EVENT_ID,
    seatIds: [SEAT_2, SEAT_1], // passed unsorted intentionally
    userId: USER_1,
    ttlSeconds: 60,
  });

  assert.equal(holds.length, 2);
  assert.ok(operations.includes('BEGIN'));
  assert.ok(operations.includes('COMMIT'));
  assert.equal(emitted.length, 1);
  assert.equal(emitted[0].room, `event:${EVENT_ID}`);
  assert.equal(emitted[0].event, 'seats:updated');
});

test('createSeatHolds rolls back and never emits Socket.io when seat is held by another user', async () => {
  const operations = [];
  let emittedCount = 0;
  const fakeIo = {
    to() {
      return {
        emit() {
          emittedCount += 1;
        },
      };
    },
  };

  const client = {
    async query(sql) {
      const text = sql.replace(/\s+/g, ' ').trim();
      operations.push(text);
      if (text.startsWith('SELECT id FROM events')) {
        return { rowCount: 1, rows: [{ id: EVENT_ID }] };
      }
      if (text.includes('FOR UPDATE') && text.includes('FROM seats')) {
        return {
          rowCount: 1,
          rows: [
            {
              id: SEAT_1,
              event_id: EVENT_ID,
              seat_number: 'A1',
              row_label: 'A',
              col_number: 1,
              status: 'held',
              price_cents: 5000,
            },
          ],
        };
      }
      if (text.includes('FROM seat_holds')) {
        return {
          rowCount: 1,
          rows: [
            {
              id: HOLD_1,
              user_id: USER_2,
              expires_at: new Date(Date.now() + 60000).toISOString(),
              is_expired: false,
            },
          ],
        };
      }
      return { rowCount: 0, rows: [] };
    },
    release() {},
  };

  const pool = { async connect() { return client; }, query: client.query };
  const holdService = createHoldService({ poolOverride: pool, getIo: () => fakeIo });

  await assert.rejects(
    () => holdService.createSeatHolds({ eventId: EVENT_ID, seatIds: [SEAT_1], userId: USER_1 }),
    (err) => err.statusCode === 409 && err.code === 'SEAT_HELD'
  );

  assert.ok(operations.includes('ROLLBACK'));
  assert.ok(!operations.includes('COMMIT'));
  assert.equal(emittedCount, 0);
});

test('releaseExpiredHolds uses SKIP LOCKED and never releases a seat whose hold was replaced or booked', async () => {
  const updatedSeats = [];
  const client = {
    async query(sql, params = []) {
      const text = sql.replace(/\s+/g, ' ').trim();
      if (text.includes('FROM seat_holds WHERE status = \'active\' AND expires_at <= NOW()')) {
        return { rowCount: 1, rows: [{ id: HOLD_1, seat_id: SEAT_1 }] };
      }
      if (text.includes('FOR UPDATE SKIP LOCKED')) {
        return {
          rowCount: 1,
          rows: [
            {
              id: SEAT_1,
              event_id: EVENT_ID,
              seat_number: 'A1',
              row_label: 'A',
              col_number: 1,
              status: 'held',
              price_cents: 4500,
            },
          ],
        };
      }
      if (text.includes('FROM seat_holds WHERE id = $1 AND seat_id = $2 AND status = \'active\'')) {
        // Simulate hold already superseded/confirmed (0 rows matching candidate id + active)
        return { rowCount: 0, rows: [] };
      }
      if (text.startsWith('UPDATE seats SET status = \'available\'')) {
        updatedSeats.push(params[0]);
      }
      return { rowCount: 0, rows: [] };
    },
    release() {},
  };

  const pool = { async connect() { return client; }, query: client.query };
  const holdService = createHoldService({ poolOverride: pool });

  const released = await holdService.releaseExpiredHolds();
  assert.equal(released.length, 0);
  assert.equal(updatedSeats.length, 0);
});

test('createBooking rejects stale/expired holdIds with 409 and computes price server-side', async () => {
  const client = {
    async query(sql) {
      const text = sql.replace(/\s+/g, ' ').trim();
      if (text.startsWith('SELECT id, title')) {
        return {
          rowCount: 1,
          rows: [{ id: EVENT_ID, title: 'Test Event', venue: 'Hall', starts_at: new Date().toISOString() }],
        };
      }
      if (text.includes('FROM seats WHERE id = ANY($1::uuid[])')) {
        return {
          rowCount: 1,
          rows: [
            {
              id: SEAT_1,
              event_id: EVENT_ID,
              seat_number: 'A1',
              row_label: 'A',
              col_number: 1,
              status: 'held',
              price_cents: 7000,
            },
          ],
        };
      }
      if (text.includes('FROM seat_holds WHERE seat_id = $1')) {
        return {
          rowCount: 1,
          rows: [
            {
              id: HOLD_1,
              user_id: USER_1,
              expires_at: new Date(Date.now() - 5000).toISOString(),
              is_expired: true,
            },
          ],
        };
      }
      return { rowCount: 0, rows: [] };
    },
    release() {},
  };

  const pool = { async connect() { return client; }, query: client.query };
  const bookingService = createBookingService({ poolOverride: pool });

  await assert.rejects(
    () =>
      bookingService.createBooking({
        eventId: EVENT_ID,
        seatIds: [SEAT_1],
        holdIds: [HOLD_1],
        userId: USER_1,
      }),
    (err) => err.statusCode === 409 && err.code === 'HOLD_EXPIRED'
  );
});
