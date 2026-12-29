import { Server } from 'socket.io';
import jwt from 'jsonwebtoken';
import { resolveAllowedOrigins } from '../config/env.js';
import { isUuid } from '../utils/validation.js';

export function eventRoom(eventId) {
  return `event:${eventId}`;
}

/**
 * Configures Socket.io with CORS, optional JWT handshake auth, and event room subscriptions.
 */
export function initSocketServer(httpServer, { clientOrigin, jwtSecret }) {
  const allowedOrigins = resolveAllowedOrigins(clientOrigin);
  const corsOrigin =
    Array.isArray(allowedOrigins) && allowedOrigins.length === 1
      ? allowedOrigins[0]
      : allowedOrigins;

  const io = new Server(httpServer, {
    cors: {
      origin: corsOrigin,
      methods: ['GET', 'POST'],
      credentials: true,
    },
  });

  io.use((socket, next) => {
    const token = socket.handshake.auth?.token;
    if (!token || typeof token !== 'string') {
      socket.data.user = null;
      return next();
    }

    try {
      const payload = jwt.verify(token, jwtSecret, { algorithms: ['HS256'] });
      socket.data.user = {
        id: payload.sub,
        role: payload.role,
      };
    } catch {
      socket.data.user = null;
    }
    return next();
  });

  io.on('connection', (socket) => {
    socket.on('event:join', (eventId) => {
      if (isUuid(eventId)) {
        socket.join(eventRoom(eventId));
      }
    });

    socket.on('event:leave', (eventId) => {
      if (isUuid(eventId)) {
        socket.leave(eventRoom(eventId));
      }
    });
  });

  return io;
}

export function emitSeatsUpdated(io, eventId, seats) {
  if (!io || !eventId || !Array.isArray(seats) || seats.length === 0) {
    return;
  }
  io.to(eventRoom(eventId)).emit('seats:updated', {
    eventId,
    seats,
    emittedAt: new Date().toISOString(),
  });
}

export function emitEventUpdated(io, event) {
  if (!io || !event) return;
  io.emit('events:changed', { type: 'updated', event });
  io.to(eventRoom(event.id)).emit('event:updated', event);
}

export function emitEventDeleted(io, eventId) {
  if (!io || !eventId) return;
  io.emit('events:changed', { type: 'deleted', eventId });
  io.to(eventRoom(eventId)).emit('event:deleted', { eventId });
}
