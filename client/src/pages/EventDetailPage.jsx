import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, Calendar, Lock, MapPin, Radio, Trash2 } from 'lucide-react';
import { apiRequest, formatCurrency, formatDateTime } from '../api/client.js';
import { useAuth } from '../context/AuthContext.jsx';
import { useEventSocket } from '../hooks/useEventSocket.js';
import { SeatGrid } from '../components/SeatGrid.jsx';
import { HoldTimerBar } from '../components/HoldTimerBar.jsx';
import { ToastBanner } from '../components/ToastBanner.jsx';

export function EventDetailPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { user, token, isAuthenticated } = useAuth();

  const [event, setEvent] = useState(null);
  const [selectedSeatIds, setSelectedSeatIds] = useState([]);
  const [holdTtl, setHoldTtl] = useState(60);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [notice, setNotice] = useState(null);

  const loadEvent = useCallback(async () => {
    try {
      const data = await apiRequest(`/events/${id}`);
      setEvent(data.event);
    } catch (err) {
      setNotice({ type: 'error', message: err.message });
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    loadEvent();
  }, [loadEvent]);

  const handleSeatsUpdated = useCallback(
    (updatedSeats) => {
      setEvent((prev) => {
        if (!prev) return prev;
        const updatesById = new Map(updatedSeats.map((s) => [s.id, s]));
        const nextSeats = prev.seats.map((seat) => updatesById.get(seat.id) || seat);
        const availableSeats = nextSeats.filter((s) => s.status === 'available').length;
        const heldSeats = nextSeats.filter((s) => s.status === 'held').length;
        const bookedSeats = nextSeats.filter((s) => s.status === 'booked').length;

        return {
          ...prev,
          seats: nextSeats,
          stats: {
            ...prev.stats,
            totalSeats: nextSeats.length,
            availableSeats,
            heldSeats,
            bookedSeats,
          },
        };
      });

      setSelectedSeatIds((prevSelected) => {
        const conflicted = [];
        const updatedMap = new Map(updatedSeats.map((s) => [s.id, s]));
        const remaining = prevSelected.filter((seatId) => {
          const changed = updatedMap.get(seatId);
          if (!changed) return true;
          const stillSelectable = changed.status === 'available';
          if (!stillSelectable && changed.heldByUserId !== user?.id) {
            conflicted.push(changed.seatNumber);
          }
          return stillSelectable;
        });

        if (conflicted.length > 0) {
          setNotice({
            type: 'info',
            message: `Seat ${conflicted.join(', ')} was just claimed by another session.`,
          });
        }
        return remaining;
      });
    },
    [user?.id]
  );

  const { connected } = useEventSocket(id, {
    token,
    onSeatsUpdated: handleSeatsUpdated,
    onEventUpdated: (updated) => setEvent(updated),
    onEventDeleted: () => {
      setNotice({ type: 'error', message: 'This event was removed by an administrator.' });
      setTimeout(() => navigate('/events'), 1500);
    },
  });

  const myHeldSeats = useMemo(() => {
    if (!event?.seats || !user?.id) return [];
    return event.seats.filter((s) => s.status === 'held' && s.heldByUserId === user.id);
  }, [event?.seats, user?.id]);

  const selectedSeats = useMemo(() => {
    if (!event?.seats) return [];
    const selectedSet = new Set(selectedSeatIds);
    return event.seats.filter((s) => selectedSet.has(s.id) && s.status === 'available');
  }, [event?.seats, selectedSeatIds]);

  const earliestExpiresAt = useMemo(() => {
    if (myHeldSeats.length === 0) return null;
    return myHeldSeats
      .map((s) => s.holdExpiresAt)
      .filter(Boolean)
      .sort()[0];
  }, [myHeldSeats]);

  const handleToggleSeat = (seat) => {
    if (!isAuthenticated) {
      setNotice({
        type: 'info',
        message: 'Sign in or create an account to hold and book seats.',
      });
      return;
    }

    if (seat.status !== 'available') return;

    setSelectedSeatIds((prev) =>
      prev.includes(seat.id) ? prev.filter((item) => item !== seat.id) : [...prev, seat.id]
    );
  };

  const handleHoldSeats = async () => {
    if (selectedSeats.length === 0) return;
    setSubmitting(true);
    setNotice(null);
    try {
      await apiRequest('/holds', {
        method: 'POST',
        body: {
          eventId: id,
          seatIds: selectedSeats.map((s) => s.id),
          ttlSeconds: holdTtl,
        },
      });
      setSelectedSeatIds([]);
      await loadEvent();
      setNotice({
        type: 'success',
        message: `Held ${selectedSeats.map((s) => s.seatNumber).join(', ')} for ${holdTtl}s. Complete confirmation before the timer expires.`,
      });
    } catch (err) {
      setNotice({ type: 'error', message: err.message });
      await loadEvent();
    } finally {
      setSubmitting(false);
    }
  };

  const handleReleaseHold = async (holdId, seatNumber) => {
    setSubmitting(true);
    setNotice(null);
    try {
      await apiRequest(`/holds/${holdId}`, { method: 'DELETE' });
      await loadEvent();
      setNotice({ type: 'info', message: `Released hold on seat ${seatNumber}.` });
    } catch (err) {
      setNotice({ type: 'error', message: err.message });
      await loadEvent();
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirmBooking = async ({ useHeldSeats }) => {
    const seatsToBook = useHeldSeats ? myHeldSeats : selectedSeats;
    if (seatsToBook.length === 0) return;

    setSubmitting(true);
    setNotice(null);
    try {
      const payload = {
        eventId: id,
        seatIds: seatsToBook.map((s) => s.id),
        ...(useHeldSeats
          ? { holdIds: seatsToBook.map((s) => s.holdId).filter(Boolean) }
          : {}),
      };
      const data = await apiRequest('/bookings', {
        method: 'POST',
        body: payload,
      });
      setSelectedSeatIds([]);
      await loadEvent();
      setNotice({
        type: 'success',
        message: `Booking confirmed (${data.booking.id.slice(0, 8)}) for seats: ${data.booking.seats
          .map((s) => s.seatNumber)
          .join(', ')}.`,
      });
    } catch (err) {
      setNotice({ type: 'error', message: err.message });
      await loadEvent();
    } finally {
      setSubmitting(false);
    }
  };

  const handleHoldExpired = useCallback(() => {
    setNotice({
      type: 'info',
      message: 'Your temporary hold expired and the seat is available again.',
    });
    loadEvent();
    setTimeout(() => {
      loadEvent();
    }, 1500);
  }, [loadEvent]);

  if (loading) {
    return <div className="card empty-state">Loading live seat map...</div>;
  }

  if (!event) {
    return (
      <div className="card empty-state">
        <p>Event not found.</p>
        <Link to="/events" className="btn btn-secondary">
          Back to Events
        </Link>
      </div>
    );
  }

  const selectedTotalCents = selectedSeats.reduce((sum, s) => sum + s.priceCents, 0);
  const heldTotalCents = myHeldSeats.reduce((sum, s) => sum + s.priceCents, 0);

  return (
    <div>
      <div style={{ marginBottom: '1rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.75rem' }}>
        <Link to="/events" className="btn btn-secondary btn-sm">
          <ArrowLeft size={15} />
          All Events
        </Link>

        <span className={`badge ${connected ? 'live' : 'offline'}`}>
          <Radio size={13} />
          {connected ? 'Live Socket.io Sync Active' : 'Connecting Live Sync...'}
        </span>
      </div>

      <div className="card" style={{ marginBottom: '1.5rem' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '1rem' }}>
          <div>
            <span className="badge" style={{ marginBottom: '0.6rem' }}>
              {event.category}
            </span>
            <h1 className="page-title">{event.title}</h1>
            <p className="page-subtitle">{event.description}</p>
          </div>
          <div style={{ textAlign: 'right' }}>
            <div style={{ fontSize: '0.82rem', color: 'var(--text-muted)' }}>Availability</div>
            <div className="mono" style={{ fontSize: '1.25rem', fontWeight: 700, color: 'var(--text-success)' }}>
              {event.stats.availableSeats} / {event.stats.totalSeats} open
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', gap: '1.5rem', marginTop: '1rem', flexWrap: 'wrap', color: 'var(--text-secondary)', fontSize: '0.92rem' }}>
          <span className="event-meta-row">
            <MapPin size={15} />
            {event.venue}
          </span>
          <span className="event-meta-row">
            <Calendar size={15} />
            {formatDateTime(event.startsAt)}
          </span>
        </div>
      </div>

      <ToastBanner notice={notice} onDismiss={() => setNotice(null)} />

      <div className="booking-layout">
        <section className="card">
          <SeatGrid
            seats={event.seats}
            selectedSeatIds={selectedSeatIds}
            currentUserId={user?.id}
            onToggleSeat={handleToggleSeat}
          />
        </section>

        <aside className="sidebar-stack">
          {myHeldSeats.length > 0 && (
            <section className="card">
              <h2 style={{ fontSize: '1.1rem', marginBottom: '0.75rem' }}>Your Active Holds</h2>
              <HoldTimerBar earliestExpiresAt={earliestExpiresAt} onExpired={handleHoldExpired} />

              <div className="summary-list">
                {myHeldSeats.map((seat) => (
                  <div key={seat.id} className="summary-item">
                    <div>
                      <span className="mono" style={{ fontWeight: 700 }}>
                        {seat.seatNumber}
                      </span>{' '}
                      <span style={{ color: 'var(--text-muted)', fontSize: '0.84rem' }}>
                        {formatCurrency(seat.priceCents)}
                      </span>
                    </div>
                    <button
                      type="button"
                      className="btn btn-danger btn-sm"
                      disabled={submitting}
                      onClick={() => handleReleaseHold(seat.holdId, seat.seatNumber)}
                      title="Release hold"
                    >
                      <Trash2 size={14} />
                      Release
                    </button>
                  </div>
                ))}
              </div>

              <hr className="divider" />
              <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '0.85rem', fontWeight: 700 }}>
                <span>Total</span>
                <span className="mono">{formatCurrency(heldTotalCents)}</span>
              </div>

              <button
                type="button"
                className="btn btn-success"
                style={{ width: '100%' }}
                disabled={submitting}
                onClick={() => handleConfirmBooking({ useHeldSeats: true })}
              >
                Confirm Held Booking
              </button>
            </section>
          )}

          <section className="card">
            <h2 style={{ fontSize: '1.1rem', marginBottom: '0.5rem' }}>Seat Selection</h2>

            {!isAuthenticated ? (
              <div>
                <p style={{ color: 'var(--text-muted)', fontSize: '0.9rem' }}>
                  You are viewing live seat availability as a guest. Sign in to hold or book seats.
                </p>
                <Link to="/login" state={{ from: `/events/${id}` }} className="btn btn-primary" style={{ width: '100%' }}>
                  <Lock size={15} />
                  Sign in to Book
                </Link>
              </div>
            ) : selectedSeats.length === 0 ? (
              <p style={{ color: 'var(--text-muted)', fontSize: '0.9rem', margin: 0 }}>
                Click one or more available seats on the map to place a temporary hold or book directly.
              </p>
            ) : (
              <div>
                <div className="summary-list">
                  {selectedSeats.map((seat) => (
                    <div key={seat.id} className="summary-item">
                      <span className="mono" style={{ fontWeight: 700 }}>
                        Seat {seat.seatNumber}
                      </span>
                      <span className="mono">{formatCurrency(seat.priceCents)}</span>
                    </div>
                  ))}
                </div>

                <div className="field" style={{ marginTop: '0.75rem' }}>
                  <label htmlFor="hold-ttl">Temporary Hold Window</label>
                  <select
                    id="hold-ttl"
                    className="select"
                    value={holdTtl}
                    onChange={(e) => setHoldTtl(Number(e.target.value))}
                  >
                    <option value={20}>20 seconds (Quick Expiry Demo)</option>
                    <option value={60}>60 seconds (Standard)</option>
                    <option value={120}>120 seconds (Extended)</option>
                  </select>
                </div>

                <hr className="divider" />
                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '0.85rem', fontWeight: 700 }}>
                  <span>Selected Total</span>
                  <span className="mono">{formatCurrency(selectedTotalCents)}</span>
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.55rem' }}>
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={submitting}
                    onClick={handleHoldSeats}
                  >
                    Place Temporary Hold ({holdTtl}s)
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    disabled={submitting}
                    onClick={() => handleConfirmBooking({ useHeldSeats: false })}
                  >
                    Book Immediately
                  </button>
                </div>
              </div>
            )}
          </section>
        </aside>
      </div>
    </div>
  );
}
