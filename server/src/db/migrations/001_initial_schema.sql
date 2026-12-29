-- LiveBook Initial Relational Schema
-- Matches the core entities: users, events, seats, bookings, booking_seats, seat_holds

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name VARCHAR(120) NOT NULL,
  email VARCHAR(255) NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role VARCHAR(20) NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'admin')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title VARCHAR(200) NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  venue VARCHAR(200) NOT NULL,
  category VARCHAR(80) NOT NULL DEFAULT 'Concert',
  starts_at TIMESTAMPTZ NOT NULL,
  ticket_price_cents INTEGER NOT NULL DEFAULT 2500 CHECK (ticket_price_cents >= 0),
  rows_count INTEGER NOT NULL CHECK (rows_count BETWEEN 1 AND 26),
  cols_count INTEGER NOT NULL CHECK (cols_count BETWEEN 1 AND 30),
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_events_starts_at ON events (starts_at);

CREATE TABLE IF NOT EXISTS seats (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id UUID NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  seat_number VARCHAR(16) NOT NULL,
  row_label VARCHAR(4) NOT NULL,
  col_number INTEGER NOT NULL CHECK (col_number >= 1),
  status VARCHAR(20) NOT NULL DEFAULT 'available' CHECK (status IN ('available', 'held', 'booked')),
  price_cents INTEGER NOT NULL DEFAULT 2500 CHECK (price_cents >= 0),
  UNIQUE (event_id, seat_number),
  UNIQUE (event_id, row_label, col_number)
);

CREATE INDEX IF NOT EXISTS idx_seats_event_id ON seats (event_id);

CREATE TABLE IF NOT EXISTS bookings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  event_id UUID NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  status VARCHAR(20) NOT NULL DEFAULT 'confirmed' CHECK (status IN ('confirmed', 'cancelled')),
  total_amount_cents INTEGER NOT NULL DEFAULT 0 CHECK (total_amount_cents >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_bookings_user_id ON bookings (user_id);
CREATE INDEX IF NOT EXISTS idx_bookings_event_id ON bookings (event_id);

CREATE TABLE IF NOT EXISTS booking_seats (
  booking_id UUID NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  seat_id UUID NOT NULL REFERENCES seats(id) ON DELETE CASCADE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  PRIMARY KEY (booking_id, seat_id)
);

-- Database-level safety invariant: a seat can belong to at most one active booking
CREATE UNIQUE INDEX IF NOT EXISTS uniq_active_booking_seat
  ON booking_seats (seat_id)
  WHERE is_active = TRUE;

CREATE TABLE IF NOT EXISTS seat_holds (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  seat_id UUID NOT NULL REFERENCES seats(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TIMESTAMPTZ NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'confirmed', 'expired', 'released')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Database-level safety invariant: at most one active hold per seat
CREATE UNIQUE INDEX IF NOT EXISTS uniq_active_seat_hold
  ON seat_holds (seat_id)
  WHERE status = 'active';

CREATE INDEX IF NOT EXISTS idx_seat_holds_active_expiry
  ON seat_holds (expires_at)
  WHERE status = 'active';
