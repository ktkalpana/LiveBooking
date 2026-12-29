# LiveBook — Real-Time Event Booking System

LiveBook is a full-stack event booking platform built with **React**, **Node.js**, **Express.js**, **PostgreSQL**, **Socket.io**, and **JWT**. It eliminates double-booking race conditions using PostgreSQL transactions and row-level locking (`SELECT ... FOR UPDATE`), synchronizes live seat states across connected clients via Socket.io event rooms, and protects administrative workflows with JWT authentication and Role-Based Access Control (RBAC).

---

## Architecture Overview

- **Frontend (`client/`)**: React 19 + Vite SPA with live seat grid, per-second hold countdown timer, conflict notifications, user booking history, and an Admin Operations Dashboard.
- **Backend (`server/`)**: Express.js REST API + Socket.io WebSocket server.
- **Database (`PostgreSQL`)**: Six relational tables (`users`, `events`, `seats`, `bookings`, `booking_seats`, `seat_holds`) with foreign keys, check constraints, and partial unique indexes (`uniq_active_booking_seat`, `uniq_active_seat_hold`).

### Concurrency & Timed Hold Lifecycle

1. **Row-Level Locking (`SELECT ... FOR UPDATE`)**:
   - Every hold (`POST /api/holds`) and booking (`POST /api/bookings`) acquires row locks on the requested `seats` rows inside a PostgreSQL transaction.
   - Requested `seatIds` are deduplicated and sorted lexicographically before locking (`ORDER BY id ASC FOR UPDATE`) to eliminate multi-seat lock-order deadlocks.
2. **Post-Commit Real-Time Broadcasts**:
   - Socket.io emits `seats:updated` to room `event:<id>` **only after** `COMMIT` succeeds so clients never observe uncommitted state.
3. **Concurrency-Safe Expiry Handling**:
   - **On-demand expiry**: If a seat holds an expired `seat_holds` row (`expires_at <= NOW()`), an incoming hold/booking transaction safely transitions that hold to `expired` inside the seat lock.
   - **Background sweeper (`holdExpiryJob.js`)**: Runs periodically, locks candidate seats with `FOR UPDATE SKIP LOCKED`, verifies the exact candidate hold row is still `active` and expired, and releases only seats still in `held` state (never touching a newer active hold or confirmed booking).

---

## Project Structure

```text
LiveBooking/
├── docker-compose.yml          # PostgreSQL 16 service
├── package.json                # Root orchestration scripts
├── vercel.json                 # Vercel Services routing (frontend SPA + backend API/WS)
├── .vercelignore               # Excludes local DB data, build artifacts, and .env files
├── scripts/dev.js              # Concurrent dev launcher (embedded PG + server + client)
├── server/
│   ├── .env.example
│   ├── src/
│   │   ├── config/             # env validation & PostgreSQL pool/transaction helper
│   │   ├── db/                 # SQL migrations, local embedded PG launcher, idempotent seed
│   │   ├── middleware/         # JWT auth, RBAC, centralized safe error handler
│   │   ├── routes/             # health, auth, events, holds, bookings, admin
│   │   ├── services/           # authService, eventService, holdService, bookingService
│   │   ├── sockets/            # Socket.io room subscriptions & post-commit emitters
│   │   ├── jobs/               # Periodic expired-hold sweeper
│   │   ├── app.js              # Express app factory
│   │   ├── server.js           # Local HTTP + Socket.io server & hold sweeper entrypoint
│   │   └── vercel.js           # Vercel serverless HTTP + Socket.io entrypoint
│   └── tests/
│       ├── unit/               # Validation, RBAC, security, locking contract tests
│       └── integration/        # Live PostgreSQL race-condition & Socket.io tests
└── client/
    ├── src/
    │   ├── api/                # Fetch client + formatters
    │   ├── context/            # AuthContext (JWT state)
    │   ├── hooks/              # useEventSocket (room-scoped WebSocket sync)
    │   ├── components/         # Navbar, SeatGrid, HoldTimerBar, ToastBanner, ProtectedRoute
    │   └── pages/              # EventsPage, EventDetailPage, MyBookingsPage, LoginPage, RegisterPage, AdminDashboardPage
    └── tests/                  # Vitest + React Testing Library UI tests
```

---

## Quick Start

### 1. Start PostgreSQL
`npm run dev` automatically starts a local embedded PostgreSQL 16 instance (stored in `.pgdata/`) via `server/src/db/localPostgres.js` if nothing is listening on port `5432`.

If you prefer Docker Desktop:

```bash
docker compose up -d
```

Or point `DATABASE_URL` in `server/.env` to any PostgreSQL 14+ instance.

### 2. Configure Environment Variables

Copy `server/.env.example` to `server/.env` and set strong values:

```bash
cp server/.env.example server/.env
```

Environment variables (from `server/.env.example` and `server/src/config/env.js`):
- `PORT`: API server port (default `4000`)
- `NODE_ENV`: `development` | `production` | `test`
- `DATABASE_URL`: PostgreSQL connection string (`DATABASE_URL_POOLED` and `POSTGRES_URL` are also supported)
- `JWT_SECRET`: Random secret (minimum 16 characters; 32+ recommended)
- `JWT_EXPIRES_IN`: Token lifetime (default `24h`)
- `CLIENT_ORIGIN`: Allowed CORS / Socket.io origin(s), comma-separated (default `http://localhost:5173`; Vercel deployment host URLs are allowed automatically when deployed on Vercel)
- `HOLD_TTL_SECONDS`: Default temporary hold duration (default `120`)
- `HOLD_SWEEP_INTERVAL_MS`: Interval for the local background expiry sweeper (default `5000`)
- `BCRYPT_ROUNDS`: Password hash work factor (default `10`)
- `SEED_ADMIN_PASSWORD` / `SEED_USER_PASSWORD`: Passwords used only when running `npm run db:seed`

### 3. Install Dependencies

```bash
npm run install:all
```

### 4. Migrate & Seed the Database

```bash
npm run db:migrate
npm run db:seed
```

Seed creates:
- Admin account: `admin@livebook.local`
- Demo user accounts: `maya@livebook.local`, `samir@livebook.local`
- 6 sample events with tiered seat maps

### 5. Run Development Servers

```bash
npm run dev
```

- Frontend: `http://localhost:5173`
- Backend API & Socket.io: `http://localhost:4000`

---

## API Reference

| Method | Endpoint | Access | Description |
|--------|----------|--------|-------------|
| `GET` | `/api/health` | Public | Health & PostgreSQL connectivity check |
| `POST` | `/api/auth/register` | Public | Register user account (`role` always `user`) |
| `POST` | `/api/auth/login` | Public | Authenticate & receive signed JWT |
| `GET` | `/api/auth/me` | Authenticated | Current authenticated profile |
| `GET` | `/api/events` | Public | List events (`?search=&category=`) with live seat counts |
| `GET` | `/api/events/:id` | Public | Event detail + ordered seat map & active holds |
| `GET` | `/api/holds/mine` | Authenticated | Active holds for current user |
| `POST` | `/api/holds` | Authenticated | Place concurrency-safe temporary hold (`ttlSeconds` 5–300) |
| `DELETE` | `/api/holds/:id` | Owner / Admin | Release active hold early |
| `GET` | `/api/bookings/mine` | Authenticated | Current user's confirmed bookings |
| `GET` | `/api/bookings/:id` | Owner / Admin | Single booking receipt |
| `POST` | `/api/bookings` | Authenticated | Confirm booking (from held seats or directly on available seats) |
| `GET` | `/api/admin/overview` | Admin (`403` otherwise) | Occupancy metrics & active holds |
| `GET` | `/api/admin/bookings` | Admin | Inspect all bookings (optional `?eventId=`) |
| `POST` | `/api/admin/events` | Admin | Create event and generate seat grid |
| `PUT` | `/api/admin/events/:id` | Admin | Update event metadata / base price |
| `DELETE` | `/api/admin/events/:id` | Admin | Delete event |
| `POST` | `/api/admin/holds/sweep` | Admin | Trigger immediate expired-hold sweep |

---

## Testing & Verification

```bash
npm test
npm run lint
npm run build
npm run audit:all
```

- Server unit and integration tests (`npm --prefix server test`): 14 tests covering validation, RBAC, locking contracts, and live PostgreSQL concurrency + Socket.io broadcasts (`server/tests/integration/concurrency.test.js` runs when PostgreSQL is reachable via `TEST_DATABASE_URL` or `DATABASE_URL`).
- Client unit tests (`npm --prefix client test`): 5 Vitest + React Testing Library tests in `client/tests/App.test.jsx`.

---

## Vercel Deployment

`vercel.json` configures Vercel Services (`frontend` in `client/` and `backend` in `server/` with entrypoint `server/src/vercel.js`), routing `/api/*` and `/socket.io*` to the backend and all other paths to the Vite SPA.

- **Database & secrets**: Set `DATABASE_URL` (or `DATABASE_URL_POOLED`) and `JWT_SECRET` in Vercel environment variables, then run migrations (`npm run db:migrate`) and optional seed (`npm run db:seed`) against the remote database.
- **Realtime transport**: Client Socket.io connections use `transports: ['websocket']` for Vercel Functions compatibility. Note that without an external Socket.io adapter or scheduled trigger, WebSocket room broadcasts and `holdExpiryJob.js` are scoped per function instance, while PostgreSQL `FOR UPDATE` locking and on-demand hold expiry keep seat state consistent across instances.
