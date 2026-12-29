import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Calendar, MapPin, Search, Users } from 'lucide-react';
import { io } from 'socket.io-client';
import { apiRequest, formatCurrency, formatDateTime } from '../api/client.js';
import { ToastBanner } from '../components/ToastBanner.jsx';

const CATEGORIES = ['All', 'Music', 'Conference', 'Jazz', 'Cinema', 'General'];

export function EventsPage() {
  const [events, setEvents] = useState([]);
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('All');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const loadEvents = useCallback(async () => {
    try {
      setError(null);
      const params = new URLSearchParams();
      if (search.trim()) params.set('search', search.trim());
      if (category !== 'All') params.set('category', category);
      const qs = params.toString();
      const data = await apiRequest(`/events${qs ? `?${qs}` : ''}`);
      setEvents(data.events || []);
    } catch (err) {
      setError({ type: 'error', message: err.message });
    } finally {
      setLoading(false);
    }
  }, [search, category]);

  useEffect(() => {
    const timer = setTimeout(() => {
      loadEvents();
    }, 150);
    return () => clearTimeout(timer);
  }, [loadEvents]);

  useEffect(() => {
    const socket = io('/', {
      path: '/socket.io',
      transports: ['websocket'],
    });
    socket.on('events:changed', () => {
      loadEvents();
    });
    return () => {
      socket.disconnect();
    };
  }, [loadEvents]);

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Upcoming Live Events</h1>
          <p className="page-subtitle">
            Browse real-time seat availability, place temporary holds, and confirm bookings with
            PostgreSQL row-level concurrency protection.
          </p>
        </div>
      </div>

      <ToastBanner notice={error} onDismiss={() => setError(null)} />

      <div className="toolbar">
        <div className="search-box">
          <Search size={17} />
          <input
            type="search"
            className="input"
            placeholder="Search events or venues..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            aria-label="Search events or venues"
          />
        </div>

        <div className="chip-row" role="tablist" aria-label="Filter by category">
          {CATEGORIES.map((cat) => (
            <button
              key={cat}
              type="button"
              className={`chip ${category === cat ? 'active' : ''}`}
              onClick={() => setCategory(cat)}
            >
              {cat}
            </button>
          ))}
        </div>
      </div>

      {loading ? (
        <div className="card empty-state">Loading events...</div>
      ) : events.length === 0 ? (
        <div className="card empty-state">
          <p>No events match your current filters.</p>
        </div>
      ) : (
        <div className="events-grid">
          {events.map((event, idx) => {
            const total = event.stats?.totalSeats || 0;
            const available = event.stats?.availableSeats || 0;
            const held = event.stats?.heldSeats || 0;
            const pct = total > 0 ? Math.round((available / total) * 100) : 0;

            return (
              <article key={event.id} className={`card event-card event-card--${idx % 6}`}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span className="badge">{event.category}</span>
                  <span className="mono event-card-price">
                    From {formatCurrency(event.ticketPriceCents)}
                  </span>
                </div>

                <div>
                  <h2 style={{ fontSize: '1.22rem', marginBottom: '0.35rem' }}>{event.title}</h2>
                  <p className="event-card-desc">
                    {event.description || 'Live reserved-seating event.'}
                  </p>
                </div>

                <div className="event-meta">
                  <span className="event-meta-row">
                    <MapPin size={15} />
                    {event.venue}
                  </span>
                  <span className="event-meta-row">
                    <Calendar size={15} />
                    {formatDateTime(event.startsAt)}
                  </span>
                  <span className="event-meta-row">
                    <Users size={15} />
                    {available} of {total} seats available
                    {held > 0 ? ` (${held} held)` : ''}
                  </span>
                </div>

                <div className="progress-track" aria-label={`${pct}% seats available`}>
                  <div className="progress-fill" style={{ width: `${pct}%` }} />
                </div>

                <div style={{ marginTop: 'auto', paddingTop: '0.35rem' }}>
                  <Link to={`/events/${event.id}`} className="btn btn-primary" style={{ width: '100%' }}>
                    Select Seats
                  </Link>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
