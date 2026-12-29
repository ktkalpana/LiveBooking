import { getPool, query as defaultQuery, withTransaction } from '../config/db.js';
import { buildEventSeats } from '../db/seed.js';
import {
  AppError,
  assertUuid,
  validateInt,
  validateIsoDate,
  validateString,
} from '../utils/validation.js';
import { emitEventDeleted, emitEventUpdated } from '../sockets/index.js';

function mapEventSummary(row) {
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    venue: row.venue,
    category: row.category,
    startsAt: row.starts_at,
    ticketPriceCents: row.ticket_price_cents,
    rowsCount: row.rows_count,
    colsCount: row.cols_count,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    stats: {
      totalSeats: row.total_seats ?? 0,
      availableSeats: row.available_seats ?? 0,
      heldSeats: row.held_seats ?? 0,
      bookedSeats: row.booked_seats ?? 0,
    },
  };
}

function mapSeatRow(row) {
  const hasLiveHold = row.status === 'held' && Boolean(row.hold_id);
  const effectiveStatus = row.status === 'held' && !hasLiveHold ? 'available' : row.status;

  return {
    id: row.id,
    eventId: row.event_id,
    seatNumber: row.seat_number,
    rowLabel: row.row_label,
    colNumber: row.col_number,
    status: effectiveStatus,
    priceCents: row.price_cents,
    holdId: hasLiveHold ? row.hold_id : null,
    heldByUserId: hasLiveHold ? row.held_by_user_id : null,
    holdExpiresAt: hasLiveHold ? row.hold_expires_at : null,
  };
}

export function createEventService({ poolOverride = null, getIo = () => null } = {}) {
  const resolvePool = () => poolOverride || getPool();
  const runQuery = (text, params) =>
    poolOverride ? poolOverride.query(text, params) : defaultQuery(text, params);

  async function listEvents({ search = '', category = '' } = {}) {
    const cleanSearch = typeof search === 'string' ? search.trim() : '';
    const cleanCategory = typeof category === 'string' ? category.trim() : '';
    const escapedSearch = cleanSearch ? cleanSearch.replace(/[%_\\]/g, '\\$&') : null;
    const categoryParam = cleanCategory && cleanCategory.toLowerCase() !== 'all' ? cleanCategory : null;

    const result = await runQuery(
      `SELECT
        e.id, e.title, e.description, e.venue, e.category, e.starts_at,
        e.ticket_price_cents, e.rows_count, e.cols_count, e.created_at, e.updated_at,
        COUNT(s.id)::int AS total_seats,
        COUNT(s.id) FILTER (
          WHERE s.status = 'available' OR (s.status = 'held' AND sh.id IS NULL)
        )::int AS available_seats,
        COUNT(s.id) FILTER (
          WHERE s.status = 'held' AND sh.id IS NOT NULL
        )::int AS held_seats,
        COUNT(s.id) FILTER (WHERE s.status = 'booked')::int AS booked_seats
      FROM events e
      LEFT JOIN seats s ON s.event_id = e.id
      LEFT JOIN seat_holds sh
        ON sh.seat_id = s.id AND sh.status = 'active' AND sh.expires_at > NOW()
      WHERE
        ($1::text IS NULL OR e.title ILIKE '%' || $1 || '%' ESCAPE '\\'
          OR e.venue ILIKE '%' || $1 || '%' ESCAPE '\\')
        AND ($2::text IS NULL OR LOWER(e.category) = LOWER($2))
      GROUP BY e.id
      ORDER BY e.starts_at ASC, e.created_at DESC`,
      [escapedSearch, categoryParam]
    );

    return result.rows.map(mapEventSummary);
  }

  async function getEventById(eventId) {
    assertUuid(eventId, 'eventId');

    const eventRes = await runQuery(
      `SELECT
        e.id, e.title, e.description, e.venue, e.category, e.starts_at,
        e.ticket_price_cents, e.rows_count, e.cols_count, e.created_at, e.updated_at,
        COUNT(s.id)::int AS total_seats,
        COUNT(s.id) FILTER (
          WHERE s.status = 'available' OR (s.status = 'held' AND sh.id IS NULL)
        )::int AS available_seats,
        COUNT(s.id) FILTER (
          WHERE s.status = 'held' AND sh.id IS NOT NULL
        )::int AS held_seats,
        COUNT(s.id) FILTER (WHERE s.status = 'booked')::int AS booked_seats
      FROM events e
      LEFT JOIN seats s ON s.event_id = e.id
      LEFT JOIN seat_holds sh
        ON sh.seat_id = s.id AND sh.status = 'active' AND sh.expires_at > NOW()
      WHERE e.id = $1
      GROUP BY e.id`,
      [eventId]
    );

    if (eventRes.rowCount === 0) {
      throw new AppError(404, 'Event not found', 'EVENT_NOT_FOUND');
    }

    const seatsRes = await runQuery(
      `SELECT
        s.id, s.event_id, s.seat_number, s.row_label, s.col_number, s.status, s.price_cents,
        sh.id AS hold_id, sh.user_id AS held_by_user_id, sh.expires_at AS hold_expires_at
      FROM seats s
      LEFT JOIN seat_holds sh
        ON sh.seat_id = s.id AND sh.status = 'active' AND sh.expires_at > NOW()
      WHERE s.event_id = $1
      ORDER BY s.row_label ASC, s.col_number ASC`,
      [eventId]
    );

    return {
      ...mapEventSummary(eventRes.rows[0]),
      seats: seatsRes.rows.map(mapSeatRow),
    };
  }

  async function createEvent(input, adminUserId) {
    const title = validateString(input?.title, 'Title', { min: 3, max: 200 });
    const description = validateString(input?.description, 'Description', {
      min: 0,
      max: 2000,
      allowEmpty: true,
    });
    const venue = validateString(input?.venue, 'Venue', { min: 2, max: 200 });
    const category = validateString(input?.category || 'General', 'Category', {
      min: 2,
      max: 80,
    });
    const startsAt = validateIsoDate(input?.startsAt, 'startsAt');
    const ticketPriceCents = validateInt(input?.ticketPriceCents, 'ticketPriceCents', {
      min: 0,
      max: 10000000,
    });
    const rowsCount = validateInt(input?.rowsCount ?? 5, 'rowsCount', { min: 1, max: 26 });
    const colsCount = validateInt(input?.colsCount ?? 8, 'colsCount', { min: 1, max: 30 });

    const createdEventId = await withTransaction(async (client) => {
      const eventRes = await client.query(
        `INSERT INTO events (
          title, description, venue, category, starts_at,
          ticket_price_cents, rows_count, cols_count, created_by
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
        RETURNING id`,
        [
          title,
          description,
          venue,
          category,
          startsAt,
          ticketPriceCents,
          rowsCount,
          colsCount,
          adminUserId,
        ]
      );

      const eventId = eventRes.rows[0].id;
      const seats = buildEventSeats(eventId, rowsCount, colsCount, ticketPriceCents);

      const seatNumbers = seats.map((s) => s.seatNumber);
      const rowLabels = seats.map((s) => s.rowLabel);
      const colNumbers = seats.map((s) => s.colNumber);
      const prices = seats.map((s) => s.priceCents);

      await client.query(
        `INSERT INTO seats (event_id, seat_number, row_label, col_number, price_cents)
         SELECT $1, * FROM unnest($2::text[], $3::text[], $4::int[], $5::int[])`,
        [eventId, seatNumbers, rowLabels, colNumbers, prices]
      );

      return eventId;
    }, resolvePool());

    const created = await getEventById(createdEventId);
    emitEventUpdated(getIo(), created);
    return created;
  }

  async function updateEvent(eventId, input) {
    assertUuid(eventId, 'eventId');

    const title =
      input?.title !== undefined
        ? validateString(input.title, 'Title', { min: 3, max: 200 })
        : null;
    const description =
      input?.description !== undefined
        ? validateString(input.description, 'Description', { min: 0, max: 2000, allowEmpty: true })
        : null;
    const venue =
      input?.venue !== undefined
        ? validateString(input.venue, 'Venue', { min: 2, max: 200 })
        : null;
    const category =
      input?.category !== undefined
        ? validateString(input.category, 'Category', { min: 2, max: 80 })
        : null;
    const startsAt =
      input?.startsAt !== undefined ? validateIsoDate(input.startsAt, 'startsAt') : null;
    const ticketPriceCents =
      input?.ticketPriceCents !== undefined
        ? validateInt(input.ticketPriceCents, 'ticketPriceCents', { min: 0, max: 10000000 })
        : null;

    await withTransaction(async (client) => {
      const existing = await client.query('SELECT id FROM events WHERE id = $1 FOR UPDATE', [
        eventId,
      ]);
      if (existing.rowCount === 0) {
        throw new AppError(404, 'Event not found', 'EVENT_NOT_FOUND');
      }

      await client.query(
        `UPDATE events
         SET
           title = COALESCE($2, title),
           description = COALESCE($3, description),
           venue = COALESCE($4, venue),
           category = COALESCE($5, category),
           starts_at = COALESCE($6, starts_at),
           ticket_price_cents = COALESCE($7, ticket_price_cents),
           updated_at = NOW()
         WHERE id = $1`,
        [eventId, title, description, venue, category, startsAt, ticketPriceCents]
      );

      if (ticketPriceCents !== null) {
        await client.query(
          `UPDATE seats
           SET price_cents = CASE
             WHEN row_label IN ('A', 'B') THEN (ROUND(($2 * 1.4) / 100.0)::int * 100)
             ELSE $2
           END
           WHERE event_id = $1 AND status = 'available'`,
          [eventId, ticketPriceCents]
        );
      }
    }, resolvePool());

    const updated = await getEventById(eventId);
    emitEventUpdated(getIo(), updated);
    return updated;
  }

  async function deleteEvent(eventId) {
    assertUuid(eventId, 'eventId');
    const result = await runQuery('DELETE FROM events WHERE id = $1 RETURNING id', [eventId]);
    if (result.rowCount === 0) {
      throw new AppError(404, 'Event not found', 'EVENT_NOT_FOUND');
    }
    emitEventDeleted(getIo(), eventId);
    return { deletedId: eventId };
  }

  return {
    listEvents,
    getEventById,
    createEvent,
    updateEvent,
    deleteEvent,
  };
}
