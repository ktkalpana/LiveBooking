import { getPool, query as defaultQuery, withTransaction } from '../config/db.js';
import {
  AppError,
  assertUuid,
  parseOptionalUuidArray,
  parseSeatIds,
} from '../utils/validation.js';
import { emitSeatsUpdated } from '../sockets/index.js';

export function createBookingService({
  poolOverride = null,
  getIo = () => null,
  onHoldExpiredDuringBooking = null,
} = {}) {
  const resolvePool = () => poolOverride || getPool();
  const runQuery = (text, params) =>
    poolOverride ? poolOverride.query(text, params) : defaultQuery(text, params);

  /**
   * Confirms a booking for one or more seats inside a row-locked PostgreSQL transaction.
   * Supports confirming existing active holds (when holdIds provided) or direct booking
   * of available/user-held seats.
   */
  async function createBooking({ eventId, seatIds, holdIds = null, userId }) {
    assertUuid(eventId, 'eventId');
    assertUuid(userId, 'userId');
    const sortedSeatIds = parseSeatIds(seatIds);
    const sortedHoldIds = parseOptionalUuidArray(holdIds, 'holdIds');

    let sawExpiredHold = false;

    try {
      const { booking, seatUpdates } = await withTransaction(async (client) => {
        const eventRes = await client.query(
          'SELECT id, title, venue, starts_at FROM events WHERE id = $1',
          [eventId]
        );
        if (eventRes.rowCount === 0) {
          throw new AppError(404, 'Event not found', 'EVENT_NOT_FOUND');
        }
        const event = eventRes.rows[0];

        // Deterministic lock acquisition order prevents deadlocks across concurrent requests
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

        const matchedHoldIds = new Set();
        const confirmedHoldIds = [];
        let totalAmountCents = 0;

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

          const holdRes = await client.query(
            `SELECT id, user_id, expires_at, (expires_at <= NOW()) AS is_expired
             FROM seat_holds
             WHERE seat_id = $1 AND status = 'active'
             FOR UPDATE`,
            [seat.id]
          );

          if (holdRes.rowCount > 0) {
            const hold = holdRes.rows[0];
            if (hold.is_expired) {
              sawExpiredHold = true;
              if (sortedHoldIds) {
                throw new AppError(
                  409,
                  `Your hold on seat ${seat.seat_number} has expired. Please select the seat again.`,
                  'HOLD_EXPIRED'
                );
              }
              await client.query(
                `UPDATE seat_holds SET status = 'expired' WHERE id = $1 AND status = 'active'`,
                [hold.id]
              );
            } else {
              if (hold.user_id !== userId) {
                throw new AppError(
                  409,
                  `Seat ${seat.seat_number} is currently held by another user`,
                  'SEAT_HELD_BY_OTHER'
                );
              }
              if (sortedHoldIds && !sortedHoldIds.includes(hold.id)) {
                throw new AppError(
                  409,
                  `Hold mismatch for seat ${seat.seat_number}`,
                  'HOLD_MISMATCH'
                );
              }
              matchedHoldIds.add(hold.id);
              confirmedHoldIds.push(hold.id);
            }
          } else {
            if (sortedHoldIds) {
              throw new AppError(
                409,
                `Hold for seat ${seat.seat_number} is no longer active`,
                'HOLD_EXPIRED'
              );
            }
            if (seat.status !== 'available') {
              throw new AppError(
                409,
                `Seat ${seat.seat_number} is currently unavailable`,
                'SEAT_UNAVAILABLE'
              );
            }
          }

          totalAmountCents += seat.price_cents;
        }

        if (sortedHoldIds && matchedHoldIds.size !== sortedHoldIds.length) {
          throw new AppError(
            409,
            'One or more provided holdIds do not match the requested seats',
            'HOLD_MISMATCH'
          );
        }

        const bookingRes = await client.query(
          `INSERT INTO bookings (user_id, event_id, status, total_amount_cents)
           VALUES ($1, $2, 'confirmed', $3)
           RETURNING id, user_id, event_id, status, total_amount_cents, created_at`,
          [userId, eventId, totalAmountCents]
        );
        const bookingRow = bookingRes.rows[0];

        await client.query(
          `INSERT INTO booking_seats (booking_id, seat_id, is_active)
           SELECT $1, unnest($2::uuid[]), TRUE`,
          [bookingRow.id, sortedSeatIds]
        );

        if (confirmedHoldIds.length > 0) {
          await client.query(
            `UPDATE seat_holds
             SET status = 'confirmed'
             WHERE id = ANY($1::uuid[]) AND status = 'active'`,
            [confirmedHoldIds]
          );
        }

        await client.query(`UPDATE seats SET status = 'booked' WHERE id = ANY($1::uuid[])`, [
          sortedSeatIds,
        ]);

        const updatedSeats = seatsRes.rows.map((seat) => ({
          id: seat.id,
          eventId: seat.event_id,
          seatNumber: seat.seat_number,
          rowLabel: seat.row_label,
          colNumber: seat.col_number,
          status: 'booked',
          priceCents: seat.price_cents,
          holdId: null,
          heldByUserId: null,
          holdExpiresAt: null,
        }));

        return {
          booking: {
            id: bookingRow.id,
            userId: bookingRow.user_id,
            eventId: bookingRow.event_id,
            eventTitle: event.title,
            eventVenue: event.venue,
            eventStartsAt: event.starts_at,
            status: bookingRow.status,
            totalAmountCents: bookingRow.total_amount_cents,
            createdAt: bookingRow.created_at,
            seats: updatedSeats.map((s) => ({
              id: s.id,
              seatNumber: s.seatNumber,
              priceCents: s.priceCents,
            })),
          },
          seatUpdates: updatedSeats,
        };
      }, resolvePool());

      emitSeatsUpdated(getIo(), eventId, seatUpdates);
      return booking;
    } catch (error) {
      if (sawExpiredHold && typeof onHoldExpiredDuringBooking === 'function') {
        onHoldExpiredDuringBooking().catch(() => {});
      }
      throw error;
    }
  }

  async function listUserBookings(userId) {
    assertUuid(userId, 'userId');
    const result = await runQuery(
      `SELECT
        b.id, b.user_id, b.event_id, b.status, b.total_amount_cents, b.created_at,
        e.title AS event_title, e.venue AS event_venue, e.starts_at AS event_starts_at,
        COALESCE(
          json_agg(
            json_build_object(
              'id', s.id,
              'seatNumber', s.seat_number,
              'priceCents', s.price_cents
            )
            ORDER BY s.row_label ASC, s.col_number ASC
          ) FILTER (WHERE s.id IS NOT NULL),
          '[]'::json
        ) AS seats
      FROM bookings b
      JOIN events e ON e.id = b.event_id
      LEFT JOIN booking_seats bs ON bs.booking_id = b.id
      LEFT JOIN seats s ON s.id = bs.seat_id
      WHERE b.user_id = $1
      GROUP BY b.id, e.id
      ORDER BY b.created_at DESC`,
      [userId]
    );

    return result.rows.map((row) => ({
      id: row.id,
      userId: row.user_id,
      eventId: row.event_id,
      eventTitle: row.event_title,
      eventVenue: row.event_venue,
      eventStartsAt: row.event_starts_at,
      status: row.status,
      totalAmountCents: row.total_amount_cents,
      createdAt: row.created_at,
      seats: row.seats,
    }));
  }

  async function getBookingById(bookingId, requester) {
    assertUuid(bookingId, 'bookingId');

    const result = await runQuery(
      `SELECT
        b.id, b.user_id, b.event_id, b.status, b.total_amount_cents, b.created_at,
        e.title AS event_title, e.venue AS event_venue, e.starts_at AS event_starts_at,
        u.name AS user_name, u.email AS user_email,
        COALESCE(
          json_agg(
            json_build_object(
              'id', s.id,
              'seatNumber', s.seat_number,
              'priceCents', s.price_cents
            )
            ORDER BY s.row_label ASC, s.col_number ASC
          ) FILTER (WHERE s.id IS NOT NULL),
          '[]'::json
        ) AS seats
      FROM bookings b
      JOIN events e ON e.id = b.event_id
      JOIN users u ON u.id = b.user_id
      LEFT JOIN booking_seats bs ON bs.booking_id = b.id
      LEFT JOIN seats s ON s.id = bs.seat_id
      WHERE b.id = $1
      GROUP BY b.id, e.id, u.id`,
      [bookingId]
    );

    if (result.rowCount === 0) {
      throw new AppError(404, 'Booking not found', 'BOOKING_NOT_FOUND');
    }

    const row = result.rows[0];
    if (row.user_id !== requester.id && requester.role !== 'admin') {
      throw new AppError(403, 'You do not have access to this booking', 'FORBIDDEN');
    }

    return {
      id: row.id,
      userId: row.user_id,
      userName: row.user_name,
      userEmail: row.user_email,
      eventId: row.event_id,
      eventTitle: row.event_title,
      eventVenue: row.event_venue,
      eventStartsAt: row.event_starts_at,
      status: row.status,
      totalAmountCents: row.total_amount_cents,
      createdAt: row.created_at,
      seats: row.seats,
    };
  }

  async function listAllBookingsAdmin({ eventId = null } = {}) {
    if (eventId) {
      assertUuid(eventId, 'eventId');
    }

    const result = await runQuery(
      `SELECT
        b.id, b.user_id, b.event_id, b.status, b.total_amount_cents, b.created_at,
        u.name AS user_name, u.email AS user_email,
        e.title AS event_title, e.venue AS event_venue, e.starts_at AS event_starts_at,
        COALESCE(
          json_agg(
            json_build_object(
              'id', s.id,
              'seatNumber', s.seat_number,
              'priceCents', s.price_cents
            )
            ORDER BY s.row_label ASC, s.col_number ASC
          ) FILTER (WHERE s.id IS NOT NULL),
          '[]'::json
        ) AS seats
      FROM bookings b
      JOIN users u ON u.id = b.user_id
      JOIN events e ON e.id = b.event_id
      LEFT JOIN booking_seats bs ON bs.booking_id = b.id
      LEFT JOIN seats s ON s.id = bs.seat_id
      WHERE ($1::uuid IS NULL OR b.event_id = $1)
      GROUP BY b.id, u.id, e.id
      ORDER BY b.created_at DESC
      LIMIT 200`,
      [eventId]
    );

    return result.rows.map((row) => ({
      id: row.id,
      userId: row.user_id,
      userName: row.user_name,
      userEmail: row.user_email,
      eventId: row.event_id,
      eventTitle: row.event_title,
      eventVenue: row.event_venue,
      eventStartsAt: row.event_starts_at,
      status: row.status,
      totalAmountCents: row.total_amount_cents,
      createdAt: row.created_at,
      seats: row.seats,
    }));
  }

  async function getAdminOverview() {
    const [countsRes, holdsRes] = await Promise.all([
      runQuery(`
        SELECT
          (SELECT COUNT(*)::int FROM events) AS total_events,
          (SELECT COUNT(*)::int FROM bookings WHERE status = 'confirmed') AS total_bookings,
          (SELECT COALESCE(SUM(total_amount_cents), 0)::bigint FROM bookings WHERE status = 'confirmed') AS total_revenue_cents,
          (SELECT COUNT(*)::int FROM seats WHERE status = 'booked') AS booked_seats,
          (SELECT COUNT(*)::int FROM seats) AS total_seats,
          (SELECT COUNT(*)::int FROM seat_holds WHERE status = 'active' AND expires_at > NOW()) AS active_holds
      `),
      runQuery(`
        SELECT
          sh.id, sh.expires_at, sh.created_at,
          s.seat_number, e.id AS event_id, e.title AS event_title,
          u.name AS user_name, u.email AS user_email
        FROM seat_holds sh
        JOIN seats s ON s.id = sh.seat_id
        JOIN events e ON e.id = s.event_id
        JOIN users u ON u.id = sh.user_id
        WHERE sh.status = 'active' AND sh.expires_at > NOW()
        ORDER BY sh.expires_at ASC
        LIMIT 50
      `),
    ]);

    const c = countsRes.rows[0];
    return {
      metrics: {
        totalEvents: c.total_events,
        totalBookings: c.total_bookings,
        totalRevenueCents: Number(c.total_revenue_cents),
        bookedSeats: c.booked_seats,
        totalSeats: c.total_seats,
        activeHolds: c.active_holds,
      },
      activeHolds: holdsRes.rows.map((row) => ({
        id: row.id,
        eventId: row.event_id,
        eventTitle: row.event_title,
        seatNumber: row.seat_number,
        userName: row.user_name,
        userEmail: row.user_email,
        expiresAt: row.expires_at,
        createdAt: row.created_at,
      })),
    };
  }

  return {
    createBooking,
    listUserBookings,
    getBookingById,
    listAllBookingsAdmin,
    getAdminOverview,
  };
}
