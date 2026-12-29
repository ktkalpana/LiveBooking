import { getPool, query as defaultQuery, withTransaction } from '../config/db.js';
import { AppError, assertUuid, parseSeatIds } from '../utils/validation.js';
import { emitSeatsUpdated } from '../sockets/index.js';

export function createHoldService({
  poolOverride = null,
  getIo = () => null,
  defaultTtlSeconds = 120,
} = {}) {
  const resolvePool = () => poolOverride || getPool();
  const runQuery = (text, params) =>
    poolOverride ? poolOverride.query(text, params) : defaultQuery(text, params);

  /**
   * Acquires temporary holds on one or more seats inside a row-locked transaction.
   * Expired holds encountered on requested seats are atomically transitioned to 'expired'.
   */
  async function createSeatHolds({ eventId, seatIds, userId, ttlSeconds = defaultTtlSeconds }) {
    assertUuid(eventId, 'eventId');
    assertUuid(userId, 'userId');
    const sortedSeatIds = parseSeatIds(seatIds);

    const { holds, seatUpdates } = await withTransaction(async (client) => {
      const eventCheck = await client.query('SELECT id FROM events WHERE id = $1', [eventId]);
      if (eventCheck.rowCount === 0) {
        throw new AppError(404, 'Event not found', 'EVENT_NOT_FOUND');
      }

      // Lock all requested seats in ascending UUID order to avoid deadlocks across concurrent requests
      const seatsRes = await client.query(
        `SELECT id, event_id, seat_number, row_label, col_number, status, price_cents
         FROM seats
         WHERE id = ANY($1::uuid[])
         ORDER BY id ASC
         FOR UPDATE`,
        [sortedSeatIds]
      );

      if (seatsRes.rowCount !== sortedSeatIds.length) {
        throw new AppError(404, 'One or more requested seats were not found', 'SEAT_NOT_FOUND');
      }

      const createdHolds = [];
      const updatedSeats = [];

      for (const seat of seatsRes.rows) {
        if (seat.event_id !== eventId) {
          throw new AppError(
            400,
            `Seat ${seat.seat_number} does not belong to the specified event`,
            'SEAT_EVENT_MISMATCH'
          );
        }

        if (seat.status === 'booked') {
          throw new AppError(
            409,
            `Seat ${seat.seat_number} is already booked`,
            'SEAT_ALREADY_BOOKED'
          );
        }

        const existingHoldRes = await client.query(
          `SELECT id, user_id, expires_at, (expires_at <= NOW()) AS is_expired
           FROM seat_holds
           WHERE seat_id = $1 AND status = 'active'
           FOR UPDATE`,
          [seat.id]
        );

        if (existingHoldRes.rowCount > 0) {
          const existingHold = existingHoldRes.rows[0];
          if (existingHold.is_expired) {
            // On-demand expiry inside the seat lock before granting the new hold
            await client.query(
              `UPDATE seat_holds SET status = 'expired' WHERE id = $1 AND status = 'active'`,
              [existingHold.id]
            );
          } else {
            const ownerMessage =
              existingHold.user_id === userId
                ? `Seat ${seat.seat_number} is already held by your session`
                : `Seat ${seat.seat_number} is currently held by another user`;
            throw new AppError(409, ownerMessage, 'SEAT_HELD');
          }
        }

        const holdRes = await client.query(
          `INSERT INTO seat_holds (seat_id, user_id, expires_at, status)
           VALUES ($1, $2, NOW() + make_interval(secs => $3), 'active')
           RETURNING id, seat_id, user_id, expires_at, status, created_at`,
          [seat.id, userId, ttlSeconds]
        );

        await client.query(`UPDATE seats SET status = 'held' WHERE id = $1`, [seat.id]);

        const hold = holdRes.rows[0];
        createdHolds.push({
          id: hold.id,
          seatId: hold.seat_id,
          seatNumber: seat.seat_number,
          eventId: seat.event_id,
          userId: hold.user_id,
          expiresAt: hold.expires_at,
          status: hold.status,
          priceCents: seat.price_cents,
          createdAt: hold.created_at,
        });

        updatedSeats.push({
          id: seat.id,
          eventId: seat.event_id,
          seatNumber: seat.seat_number,
          rowLabel: seat.row_label,
          colNumber: seat.col_number,
          status: 'held',
          priceCents: seat.price_cents,
          holdId: hold.id,
          heldByUserId: hold.user_id,
          holdExpiresAt: hold.expires_at,
        });
      }

      return { holds: createdHolds, seatUpdates: updatedSeats };
    }, resolvePool());

    emitSeatsUpdated(getIo(), eventId, seatUpdates);
    return holds;
  }

  /**
   * Releases an active hold owned by the caller (or any user if admin).
   */
  async function releaseSeatHold({ holdId, userId, isAdmin = false }) {
    assertUuid(holdId, 'holdId');
    assertUuid(userId, 'userId');

    const released = await withTransaction(async (client) => {
      const lookup = await client.query(
        'SELECT id, seat_id, user_id, status FROM seat_holds WHERE id = $1',
        [holdId]
      );

      if (lookup.rowCount === 0) {
        throw new AppError(404, 'Seat hold not found', 'HOLD_NOT_FOUND');
      }

      const meta = lookup.rows[0];
      if (meta.user_id !== userId && !isAdmin) {
        throw new AppError(403, 'You cannot release another user\'s seat hold', 'FORBIDDEN');
      }

      // Always acquire seat row lock before hold row lock (consistent lock order)
      const seatRes = await client.query(
        `SELECT id, event_id, seat_number, row_label, col_number, status, price_cents
         FROM seats
         WHERE id = $1
         FOR UPDATE`,
        [meta.seat_id]
      );

      const holdRes = await client.query(
        `SELECT id, seat_id, user_id, status
         FROM seat_holds
         WHERE id = $1 AND seat_id = $2
         FOR UPDATE`,
        [holdId, meta.seat_id]
      );

      if (holdRes.rowCount === 0 || holdRes.rows[0].status !== 'active') {
        throw new AppError(409, 'Seat hold is no longer active', 'HOLD_NOT_ACTIVE');
      }

      await client.query(
        `UPDATE seat_holds SET status = 'released' WHERE id = $1 AND status = 'active'`,
        [holdId]
      );

      const seat = seatRes.rows[0];
      if (seat.status === 'held') {
        await client.query(`UPDATE seats SET status = 'available' WHERE id = $1 AND status = 'held'`, [
          seat.id,
        ]);
      }

      return {
        holdId,
        eventId: seat.event_id,
        seatUpdate: {
          id: seat.id,
          eventId: seat.event_id,
          seatNumber: seat.seat_number,
          rowLabel: seat.row_label,
          colNumber: seat.col_number,
          status: 'available',
          priceCents: seat.price_cents,
          holdId: null,
          heldByUserId: null,
          holdExpiresAt: null,
        },
      };
    }, resolvePool());

    emitSeatsUpdated(getIo(), released.eventId, [released.seatUpdate]);
    return { releasedHoldId: released.holdId, seat: released.seatUpdate };
  }

  /**
   * Concurrency-safe expiry sweeper.
   * Locks the seat row first (SKIP LOCKED), verifies the specific hold row is still
   * 'active' and expired, and only then transitions the seat back to 'available'.
   */
  async function releaseExpiredHolds() {
    const candidatesRes = await runQuery(
      `SELECT id, seat_id
       FROM seat_holds
       WHERE status = 'active' AND expires_at <= NOW()
       ORDER BY seat_id ASC
       LIMIT 100`
    );

    if (candidatesRes.rowCount === 0) {
      return [];
    }

    const releasedList = await withTransaction(async (client) => {
      const released = [];

      for (const candidate of candidatesRes.rows) {
        const seatRes = await client.query(
          `SELECT id, event_id, seat_number, row_label, col_number, status, price_cents
           FROM seats
           WHERE id = $1
           FOR UPDATE SKIP LOCKED`,
          [candidate.seat_id]
        );

        if (seatRes.rowCount === 0) {
          continue;
        }

        const seat = seatRes.rows[0];
        const holdRes = await client.query(
          `SELECT id, status, (expires_at <= NOW()) AS is_expired
           FROM seat_holds
           WHERE id = $1 AND seat_id = $2 AND status = 'active'
           FOR UPDATE`,
          [candidate.id, seat.id]
        );

        if (holdRes.rowCount === 0 || !holdRes.rows[0].is_expired) {
          continue;
        }

        await client.query(
          `UPDATE seat_holds SET status = 'expired' WHERE id = $1 AND status = 'active'`,
          [candidate.id]
        );

        // Only release the seat if it is still in 'held' state; never touch a 'booked' seat
        if (seat.status === 'held') {
          await client.query(
            `UPDATE seats SET status = 'available' WHERE id = $1 AND status = 'held'`,
            [seat.id]
          );

          released.push({
            holdId: candidate.id,
            eventId: seat.event_id,
            seatUpdate: {
              id: seat.id,
              eventId: seat.event_id,
              seatNumber: seat.seat_number,
              rowLabel: seat.row_label,
              colNumber: seat.col_number,
              status: 'available',
              priceCents: seat.price_cents,
              holdId: null,
              heldByUserId: null,
              holdExpiresAt: null,
            },
          });
        }
      }

      return released;
    }, resolvePool());

    if (releasedList.length > 0) {
      const byEvent = new Map();
      for (const item of releasedList) {
        if (!byEvent.has(item.eventId)) {
          byEvent.set(item.eventId, []);
        }
        byEvent.get(item.eventId).push(item.seatUpdate);
      }
      for (const [eventId, seats] of byEvent.entries()) {
        emitSeatsUpdated(getIo(), eventId, seats);
      }
    }

    return releasedList;
  }

  async function listUserActiveHolds(userId) {
    assertUuid(userId, 'userId');
    const result = await runQuery(
      `SELECT
        sh.id, sh.seat_id, sh.user_id, sh.expires_at, sh.status, sh.created_at,
        s.seat_number, s.price_cents, s.event_id,
        e.title AS event_title, e.venue AS event_venue, e.starts_at AS event_starts_at
      FROM seat_holds sh
      JOIN seats s ON s.id = sh.seat_id
      JOIN events e ON e.id = s.event_id
      WHERE sh.user_id = $1 AND sh.status = 'active' AND sh.expires_at > NOW()
      ORDER BY sh.expires_at ASC`,
      [userId]
    );

    return result.rows.map((row) => ({
      id: row.id,
      seatId: row.seat_id,
      seatNumber: row.seat_number,
      priceCents: row.price_cents,
      eventId: row.event_id,
      eventTitle: row.event_title,
      eventVenue: row.event_venue,
      eventStartsAt: row.event_starts_at,
      userId: row.user_id,
      expiresAt: row.expires_at,
      status: row.status,
      createdAt: row.created_at,
    }));
  }

  return {
    createSeatHolds,
    releaseSeatHold,
    releaseExpiredHolds,
    listUserActiveHolds,
  };
}
