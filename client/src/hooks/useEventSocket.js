import { useEffect, useRef, useState } from 'react';
import { io } from 'socket.io-client';

/**
 * Subscribes to live Socket.io updates for an event room (`event:<id>`).
 */
export function useEventSocket(eventId, { token, onSeatsUpdated, onEventUpdated, onEventDeleted }) {
  const [connected, setConnected] = useState(false);

  const callbacksRef = useRef({ onSeatsUpdated, onEventUpdated, onEventDeleted });
  callbacksRef.current = { onSeatsUpdated, onEventUpdated, onEventDeleted };

  useEffect(() => {
    if (!eventId) return undefined;

    const socket = io('/', {
      path: '/socket.io',
      auth: token ? { token } : undefined,
      transports: ['websocket'],
    });

    socket.on('connect', () => {
      setConnected(true);
      socket.emit('event:join', eventId);
    });

    socket.on('disconnect', () => {
      setConnected(false);
    });

    socket.on('seats:updated', (payload) => {
      if (payload?.eventId === eventId) {
        callbacksRef.current.onSeatsUpdated?.(payload.seats || []);
      }
    });

    socket.on('event:updated', (updatedEvent) => {
      if (updatedEvent?.id === eventId) {
        callbacksRef.current.onEventUpdated?.(updatedEvent);
      }
    });

    socket.on('event:deleted', (payload) => {
      if (payload?.eventId === eventId) {
        callbacksRef.current.onEventDeleted?.();
      }
    });

    return () => {
      socket.emit('event:leave', eventId);
      socket.disconnect();
    };
  }, [eventId, token]);

  return { connected };
}
