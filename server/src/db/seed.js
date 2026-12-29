import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import bcrypt from 'bcryptjs';
import { closePool, getPool, withTransaction } from '../config/db.js';
import { runMigrations } from './migrate.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

dotenv.config({ path: path.resolve(__dirname, '../../.env') });

/**
 * Generates seat records for an event grid (rows A..Z, cols 1..N).
 * Front two rows receive a modest VIP tier uplift.
 */
export function buildEventSeats(eventId, rowsCount, colsCount, basePriceCents) {
  const seats = [];
  for (let r = 0; r < rowsCount; r += 1) {
    const rowLabel = String.fromCharCode(65 + r);
    const tierMultiplier = r < 2 ? 1.4 : 1;
    const priceCents = Math.round((basePriceCents * tierMultiplier) / 100) * 100;

    for (let c = 1; c <= colsCount; c += 1) {
      seats.push({
        eventId,
        seatNumber: `${rowLabel}${c}`,
        rowLabel,
        colNumber: c,
        priceCents,
      });
    }
  }
  return seats;
}

export async function seedDatabase(poolOverride = null) {
  const pool = poolOverride || getPool();
  await runMigrations(pool);

  const adminPass = process.env.SEED_ADMIN_PASSWORD;
  const userPass = process.env.SEED_USER_PASSWORD;

  if (!adminPass || !userPass) {
    throw new Error(
      'SEED_ADMIN_PASSWORD and SEED_USER_PASSWORD must be set in environment before running seed'
    );
  }

  const rounds = Number.parseInt(process.env.BCRYPT_ROUNDS || '10', 10);
  const adminHash = await bcrypt.hash(adminPass, rounds);
  const userHash = await bcrypt.hash(userPass, rounds);

  return withTransaction(async (client) => {
    const adminRes = await client.query(
      `INSERT INTO users (name, email, password_hash, role)
       VALUES ($1, $2, $3, 'admin')
       ON CONFLICT (email) DO UPDATE SET name = EXCLUDED.name
       RETURNING id, email, role`,
      ['Alex Rivera (Admin)', 'admin@livebook.local', adminHash]
    );
    const adminId = adminRes.rows[0].id;

    await client.query(
      `INSERT INTO users (name, email, password_hash, role)
       VALUES ($1, $2, $3, 'user')
       ON CONFLICT (email) DO UPDATE SET name = EXCLUDED.name`,
      ['Maya Lin', 'maya@livebook.local', userHash]
    );

    await client.query(
      `INSERT INTO users (name, email, password_hash, role)
       VALUES ($1, $2, $3, 'user')
       ON CONFLICT (email) DO UPDATE SET name = EXCLUDED.name`,
      ['Samir Patel', 'samir@livebook.local', userHash]
    );

    const existingRes = await client.query('SELECT title FROM events');
    const existingTitles = new Set(existingRes.rows.map((r) => r.title));

    const sampleEvents = [
      {
        title: 'Midnight Synthwave Live',
        description:
          'An immersive analog synth performance with spatial audio and synchronized light architecture.',
        venue: 'Aurora Concert Hall, Hall A',
        category: 'Music',
        startsAt: new Date(Date.now() + 5 * 24 * 60 * 60 * 1000).toISOString(),
        ticketPriceCents: 4500,
        rowsCount: 6,
        colsCount: 10,
      },
      {
        title: 'Systems Engineering Summit 2027',
        description:
          'Deep-dive talks on distributed consensus, Postgres internals, and high-throughput web architectures.',
        venue: 'Meridian Tech Center, Main Auditorium',
        category: 'Conference',
        startsAt: new Date(Date.now() + 12 * 24 * 60 * 60 * 1000).toISOString(),
        ticketPriceCents: 7500,
        rowsCount: 8,
        colsCount: 10,
      },
      {
        title: 'Chamber Jazz Quartet Evening',
        description:
          'Intimate acoustic quartet evening featuring modern rearrangements and classic standards.',
        venue: 'Velvet Note Lounge',
        category: 'Jazz',
        startsAt: new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString(),
        ticketPriceCents: 3500,
        rowsCount: 5,
        colsCount: 8,
      },
      {
        title: 'Indie Cinema Premiere: Glass Horizon',
        description:
          'Opening night 4K laser screening followed by a live director Q&A session.',
        venue: 'Starlight Cinema Screen 1',
        category: 'Cinema',
        startsAt: new Date(Date.now() + 8 * 24 * 60 * 60 * 1000).toISOString(),
        ticketPriceCents: 2000,
        rowsCount: 6,
        colsCount: 8,
      },
      {
        title: 'Symphonic Candlelight Strings',
        description:
          'Acoustic string ensemble performing cinematic scores in an intimate sunlit conservatory.',
        venue: 'Grand Pavilion Conservatory',
        category: 'Music',
        startsAt: new Date(Date.now() + 10 * 24 * 60 * 60 * 1000).toISOString(),
        ticketPriceCents: 5500,
        rowsCount: 5,
        colsCount: 8,
      },
      {
        title: 'Future Design & Product Forum',
        description:
          'Interactive workshops and design-systems talks with product builders and studio leads.',
        venue: 'Harborfront Innovation Stage',
        category: 'Conference',
        startsAt: new Date(Date.now() + 15 * 24 * 60 * 60 * 1000).toISOString(),
        ticketPriceCents: 6500,
        rowsCount: 6,
        colsCount: 8,
      },
    ];

    let insertedCount = 0;
    for (const evt of sampleEvents) {
      if (existingTitles.has(evt.title)) {
        continue;
      }

      const eventResult = await client.query(
        `INSERT INTO events (
          title, description, venue, category, starts_at,
          ticket_price_cents, rows_count, cols_count, created_by
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
        RETURNING id`,
        [
          evt.title,
          evt.description,
          evt.venue,
          evt.category,
          evt.startsAt,
          evt.ticketPriceCents,
          evt.rowsCount,
          evt.colsCount,
          adminId,
        ]
      );

      const eventId = eventResult.rows[0].id;
      const seats = buildEventSeats(
        eventId,
        evt.rowsCount,
        evt.colsCount,
        evt.ticketPriceCents
      );

      for (const seat of seats) {
        await client.query(
          `INSERT INTO seats (event_id, seat_number, row_label, col_number, price_cents)
           VALUES ($1, $2, $3, $4, $5)`,
          [seat.eventId, seat.seatNumber, seat.rowLabel, seat.colNumber, seat.priceCents]
        );
      }

      insertedCount += 1;
    }

    return { seededEvents: insertedCount, skipped: insertedCount === 0 };
  }, pool);
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === __filename;
if (isMain) {
  seedDatabase()
    .then((res) => {
      console.log('Seed completed:', res);
    })
    .catch((err) => {
      console.error('Seed failed:', err);
      process.exitCode = 1;
    })
    .finally(() => closePool());
}
