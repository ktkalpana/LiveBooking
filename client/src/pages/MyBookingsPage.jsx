import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Calendar, Clock, MapPin, Ticket } from 'lucide-react';
import { apiRequest, formatCurrency, formatDateTime } from '../api/client.js';
import { ToastBanner } from '../components/ToastBanner.jsx';

export function MyBookingsPage() {
  const [bookings, setBookings] = useState([]);
  const [holds, setHolds] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const loadData = useCallback(async () => {
    try {
      setError(null);
      const [bookingsData, holdsData] = await Promise.all([
        apiRequest('/bookings/mine'),
        apiRequest('/holds/mine'),
      ]);
      setBookings(bookingsData.bookings || []);
      setHolds(holdsData.holds || []);
    } catch (err) {
      setError({ type: 'error', message: err.message });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">My Bookings & Holds</h1>
          <p className="page-subtitle">
            Review your confirmed tickets and jump back to any active temporary holds before they expire.
          </p>
        </div>
      </div>

      <ToastBanner notice={error} onDismiss={() => setError(null)} />

      {loading ? (
        <div className="card empty-state">Loading your bookings...</div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
          {holds.length > 0 && (
            <section className="card">
              <h2 style={{ fontSize: '1.15rem', marginBottom: '0.85rem', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                <Clock size={18} color="var(--text-warning)" />
                Active Temporary Holds
              </h2>
              <div className="summary-list">
                {holds.map((hold) => (
                  <div key={hold.id} className="summary-item" style={{ flexWrap: 'wrap', gap: '0.75rem' }}>
                    <div>
                      <strong>{hold.eventTitle}</strong> — Seat{' '}
                      <span className="mono">{hold.seatNumber}</span> ({formatCurrency(hold.priceCents)})
                      <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>
                        Expires at {formatDateTime(hold.expiresAt)}
                      </div>
                    </div>
                    <Link to={`/events/${hold.eventId}`} className="btn btn-primary btn-sm">
                      Resume Checkout
                    </Link>
                  </div>
                ))}
              </div>
            </section>
          )}

          <section className="card">
            <h2 style={{ fontSize: '1.15rem', marginBottom: '0.85rem', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
              <Ticket size={18} color="var(--text-link)" />
              Confirmed Bookings ({bookings.length})
            </h2>

            {bookings.length === 0 ? (
              <div className="empty-state">
                <p>You have not completed any bookings yet.</p>
                <Link to="/events" className="btn btn-primary">
                  Browse Events
                </Link>
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem' }}>
                {bookings.map((booking) => (
                  <div
                    key={booking.id}
                    style={{
                      padding: '1rem',
                      borderRadius: 'var(--radius-md)',
                      background: 'var(--bg-canvas)',
                      border: '1px solid var(--border-subtle)',
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      flexWrap: 'wrap',
                      gap: '1rem',
                    }}
                  >
                    <div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', marginBottom: '0.3rem' }}>
                        <strong style={{ fontSize: '1.05rem' }}>{booking.eventTitle}</strong>
                        <span className="badge live">{booking.status}</span>
                      </div>
                      <div className="event-meta">
                        <span className="event-meta-row">
                          <MapPin size={14} /> {booking.eventVenue}
                        </span>
                        <span className="event-meta-row">
                          <Calendar size={14} /> Event: {formatDateTime(booking.eventStartsAt)}
                        </span>
                      </div>
                      <div style={{ marginTop: '0.55rem', display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
                        {booking.seats.map((seat) => (
                          <span key={seat.id} className="badge mono">
                            {seat.seatNumber}
                          </span>
                        ))}
                      </div>
                    </div>

                    <div style={{ textAlign: 'right' }}>
                      <div className="mono" style={{ fontSize: '1.15rem', fontWeight: 700, color: 'var(--text-success)' }}>
                        {formatCurrency(booking.totalAmountCents)}
                      </div>
                      <div className="mono" style={{ fontSize: '0.76rem', color: 'var(--text-muted)' }}>
                        Ref: {booking.id.slice(0, 8)}
                      </div>
                      <Link
                        to={`/events/${booking.eventId}`}
                        className="btn btn-secondary btn-sm"
                        style={{ marginTop: '0.5rem' }}
                      >
                        View Event
                      </Link>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
