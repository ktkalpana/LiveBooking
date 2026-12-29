import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Edit3, Plus, RefreshCw, Trash2 } from 'lucide-react';
import { apiRequest, formatCurrency, formatDateTime } from '../api/client.js';
import { ToastBanner } from '../components/ToastBanner.jsx';

const INITIAL_FORM = {
  title: '',
  description: '',
  venue: '',
  category: 'Music',
  startsAt: '',
  ticketPriceDollars: '45',
  rowsCount: 5,
  colsCount: 8,
};

function toLocalInputValue(isoString) {
  if (!isoString) return '';
  const date = new Date(isoString);
  const offset = date.getTimezoneOffset() * 60000;
  return new Date(date.getTime() - offset).toISOString().slice(0, 16);
}

export function AdminDashboardPage() {
  const [tab, setTab] = useState('events');
  const [overview, setOverview] = useState(null);
  const [events, setEvents] = useState([]);
  const [bookings, setBookings] = useState([]);
  const [filterEventId, setFilterEventId] = useState('');
  const [editingId, setEditingId] = useState(null);
  const [form, setForm] = useState(INITIAL_FORM);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [notice, setNotice] = useState(null);

  const loadDashboard = useCallback(async () => {
    try {
      const [ovData, evData, bkData] = await Promise.all([
        apiRequest('/admin/overview'),
        apiRequest('/events'),
        apiRequest(`/admin/bookings${filterEventId ? `?eventId=${filterEventId}` : ''}`),
      ]);
      setOverview(ovData);
      setEvents(evData.events || []);
      setBookings(bkData.bookings || []);
    } catch (err) {
      setNotice({ type: 'error', message: err.message });
    } finally {
      setLoading(false);
    }
  }, [filterEventId]);

  useEffect(() => {
    loadDashboard();
  }, [loadDashboard]);

  const handleFormSubmit = async (e) => {
    e.preventDefault();
    setSubmitting(true);
    setNotice(null);

    const priceCents = Math.round(Number(form.ticketPriceDollars) * 100);
    const payload = {
      title: form.title,
      description: form.description,
      venue: form.venue,
      category: form.category,
      startsAt: new Date(form.startsAt).toISOString(),
      ticketPriceCents: priceCents,
      ...(editingId
        ? {}
        : {
            rowsCount: Number(form.rowsCount),
            colsCount: Number(form.colsCount),
          }),
    };

    try {
      if (editingId) {
        await apiRequest(`/admin/events/${editingId}`, { method: 'PUT', body: payload });
        setNotice({ type: 'success', message: 'Event updated successfully.' });
      } else {
        await apiRequest('/admin/events', { method: 'POST', body: payload });
        setNotice({ type: 'success', message: 'Event and seat map created successfully.' });
      }
      setEditingId(null);
      setForm(INITIAL_FORM);
      await loadDashboard();
    } catch (err) {
      setNotice({ type: 'error', message: err.message });
    } finally {
      setSubmitting(false);
    }
  };

  const handleStartEdit = (evt) => {
    setEditingId(evt.id);
    setForm({
      title: evt.title,
      description: evt.description || '',
      venue: evt.venue,
      category: evt.category,
      startsAt: toLocalInputValue(evt.startsAt),
      ticketPriceDollars: String((evt.ticketPriceCents / 100).toFixed(2)),
      rowsCount: evt.rowsCount,
      colsCount: evt.colsCount,
    });
    setTab('events');
  };

  const handleDeleteEvent = async (evt) => {
    setSubmitting(true);
    setNotice(null);
    try {
      await apiRequest(`/admin/events/${evt.id}`, { method: 'DELETE' });
      if (editingId === evt.id) {
        setEditingId(null);
        setForm(INITIAL_FORM);
      }
      setNotice({ type: 'info', message: `Deleted event "${evt.title}".` });
      await loadDashboard();
    } catch (err) {
      setNotice({ type: 'error', message: err.message });
    } finally {
      setSubmitting(false);
    }
  };

  const handleSweepHolds = async () => {
    setSubmitting(true);
    try {
      const res = await apiRequest('/admin/holds/sweep', { method: 'POST' });
      setNotice({
        type: 'info',
        message: `Expired hold sweep completed (${res.releasedCount} seat(s) released).`,
      });
      await loadDashboard();
    } catch (err) {
      setNotice({ type: 'error', message: err.message });
    } finally {
      setSubmitting(false);
    }
  };

  const metrics = overview?.metrics;

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Admin Operations Dashboard</h1>
          <p className="page-subtitle">
            Create and manage events, monitor real-time seat occupancy, and inspect confirmed bookings.
          </p>
        </div>
        <button type="button" className="btn btn-secondary btn-sm" onClick={handleSweepHolds} disabled={submitting}>
          <RefreshCw size={15} />
          Sweep Expired Holds
        </button>
      </div>

      <ToastBanner notice={notice} onDismiss={() => setNotice(null)} />

      {metrics && (
        <div className="metrics-grid">
          <div className="metric-card">
            <div className="metric-label">Events</div>
            <div className="metric-value">{metrics.totalEvents}</div>
          </div>
          <div className="metric-card">
            <div className="metric-label">Confirmed Bookings</div>
            <div className="metric-value">{metrics.totalBookings}</div>
          </div>
          <div className="metric-card">
            <div className="metric-label">Revenue</div>
            <div className="metric-value">{formatCurrency(metrics.totalRevenueCents)}</div>
          </div>
          <div className="metric-card">
            <div className="metric-label">Booked Seats</div>
            <div className="metric-value">
              {metrics.bookedSeats} / {metrics.totalSeats}
            </div>
          </div>
          <div className="metric-card">
            <div className="metric-label">Active Holds</div>
            <div className="metric-value" style={{ color: 'var(--text-warning)' }}>
              {metrics.activeHolds}
            </div>
          </div>
        </div>
      )}

      <div className="chip-row" style={{ marginBottom: '1.25rem' }}>
        <button
          type="button"
          className={`chip ${tab === 'events' ? 'active' : ''}`}
          onClick={() => setTab('events')}
        >
          Manage Events ({events.length})
        </button>
        <button
          type="button"
          className={`chip ${tab === 'bookings' ? 'active' : ''}`}
          onClick={() => setTab('bookings')}
        >
          Bookings & Active Holds
        </button>
      </div>

      {loading ? (
        <div className="card empty-state">Loading dashboard...</div>
      ) : tab === 'events' ? (
        <div className="admin-events-grid">
          <section className="card">
            <h2 style={{ fontSize: '1.15rem', marginBottom: '1rem', display: 'flex', alignItems: 'center', gap: '0.45rem' }}>
              <Plus size={18} />
              {editingId ? 'Edit Event' : 'Create New Event'}
            </h2>

            <form className="form-grid" onSubmit={handleFormSubmit}>
              <div className="field">
                <label htmlFor="evt-title">Title</label>
                <input
                  id="evt-title"
                  className="input"
                  required
                  minLength={3}
                  value={form.title}
                  onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))}
                  placeholder="Summer Orchestra Gala"
                />
              </div>

              <div className="field">
                <label htmlFor="evt-venue">Venue</label>
                <input
                  id="evt-venue"
                  className="input"
                  required
                  minLength={2}
                  value={form.venue}
                  onChange={(e) => setForm((f) => ({ ...f, venue: e.target.value }))}
                  placeholder="Grand Symphony Hall"
                />
              </div>

              <div className="form-row-2">
                <div className="field">
                  <label htmlFor="evt-category">Category</label>
                  <select
                    id="evt-category"
                    className="select"
                    value={form.category}
                    onChange={(e) => setForm((f) => ({ ...f, category: e.target.value }))}
                  >
                    <option value="Music">Music</option>
                    <option value="Conference">Conference</option>
                    <option value="Jazz">Jazz</option>
                    <option value="Cinema">Cinema</option>
                    <option value="General">General</option>
                  </select>
                </div>

                <div className="field">
                  <label htmlFor="evt-price">Base Ticket Price ($)</label>
                  <input
                    id="evt-price"
                    type="number"
                    min="0"
                    step="0.01"
                    className="input"
                    required
                    value={form.ticketPriceDollars}
                    onChange={(e) => setForm((f) => ({ ...f, ticketPriceDollars: e.target.value }))}
                  />
                </div>
              </div>

              <div className="field">
                <label htmlFor="evt-start">Starts At</label>
                <input
                  id="evt-start"
                  type="datetime-local"
                  className="input"
                  required
                  value={form.startsAt}
                  onChange={(e) => setForm((f) => ({ ...f, startsAt: e.target.value }))}
                />
              </div>

              {!editingId && (
                <div className="form-row-2">
                  <div className="field">
                    <label htmlFor="evt-rows">Rows (1-26)</label>
                    <input
                      id="evt-rows"
                      type="number"
                      min={1}
                      max={26}
                      className="input"
                      required
                      value={form.rowsCount}
                      onChange={(e) => setForm((f) => ({ ...f, rowsCount: e.target.value }))}
                    />
                  </div>
                  <div className="field">
                    <label htmlFor="evt-cols">Seats / Row (1-30)</label>
                    <input
                      id="evt-cols"
                      type="number"
                      min={1}
                      max={30}
                      className="input"
                      required
                      value={form.colsCount}
                      onChange={(e) => setForm((f) => ({ ...f, colsCount: e.target.value }))}
                    />
                  </div>
                </div>
              )}

              <div className="field">
                <label htmlFor="evt-desc">Description</label>
                <textarea
                  id="evt-desc"
                  rows={3}
                  className="textarea"
                  value={form.description}
                  onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
                  placeholder="Event summary and seating notes..."
                />
              </div>

              <div style={{ display: 'flex', gap: '0.6rem' }}>
                <button type="submit" className="btn btn-primary" disabled={submitting} style={{ flex: 1 }}>
                  {editingId ? 'Save Changes' : 'Create Event'}
                </button>
                {editingId && (
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => {
                      setEditingId(null);
                      setForm(INITIAL_FORM);
                    }}
                  >
                    Cancel
                  </button>
                )}
              </div>
            </form>
          </section>

          <section className="card">
            <h2 style={{ fontSize: '1.15rem', marginBottom: '1rem' }}>Existing Events</h2>
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Event</th>
                    <th>Schedule</th>
                    <th>Seats (Avail / Booked)</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {events.map((evt) => (
                    <tr key={evt.id}>
                      <td>
                        <Link to={`/events/${evt.id}`} style={{ fontWeight: 700, color: 'var(--text-link)' }}>
                          {evt.title}
                        </Link>
                        <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>{evt.venue}</div>
                      </td>
                      <td>{formatDateTime(evt.startsAt)}</td>
                      <td className="mono">
                        {evt.stats.availableSeats} / {evt.stats.bookedSeats} ({evt.stats.totalSeats} total)
                      </td>
                      <td>
                        <div style={{ display: 'flex', gap: '0.4rem' }}>
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            onClick={() => handleStartEdit(evt)}
                          >
                            <Edit3 size={14} />
                            Edit
                          </button>
                          <button
                            type="button"
                            className="btn btn-danger btn-sm"
                            onClick={() => handleDeleteEvent(evt)}
                            disabled={submitting}
                          >
                            <Trash2 size={14} />
                            Delete
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
          <section className="card">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem', flexWrap: 'wrap', gap: '0.75rem' }}>
              <h2 style={{ fontSize: '1.15rem' }}>Confirmed Bookings ({bookings.length})</h2>
              <select
                className="select"
                style={{ width: 'auto', minWidth: '220px' }}
                value={filterEventId}
                onChange={(e) => setFilterEventId(e.target.value)}
                aria-label="Filter bookings by event"
              >
                <option value="">All Events</option>
                {events.map((evt) => (
                  <option key={evt.id} value={evt.id}>
                    {evt.title}
                  </option>
                ))}
              </select>
            </div>

            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Ref</th>
                    <th>Guest</th>
                    <th>Event</th>
                    <th>Seats</th>
                    <th>Total</th>
                    <th>Booked At</th>
                  </tr>
                </thead>
                <tbody>
                  {bookings.length === 0 ? (
                    <tr>
                      <td colSpan={6} style={{ textAlign: 'center', color: 'var(--text-muted)' }}>
                        No bookings recorded yet.
                      </td>
                    </tr>
                  ) : (
                    bookings.map((bk) => (
                      <tr key={bk.id}>
                        <td className="mono">{bk.id.slice(0, 8)}</td>
                        <td>
                          <div>{bk.userName}</div>
                          <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>{bk.userEmail}</div>
                        </td>
                        <td>{bk.eventTitle}</td>
                        <td className="mono">{bk.seats.map((s) => s.seatNumber).join(', ')}</td>
                        <td className="mono">{formatCurrency(bk.totalAmountCents)}</td>
                        <td>{formatDateTime(bk.createdAt)}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>

          <section className="card">
            <h2 style={{ fontSize: '1.15rem', marginBottom: '1rem' }}>
              Active Seat Holds ({overview?.activeHolds?.length || 0})
            </h2>
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Event</th>
                    <th>Seat</th>
                    <th>User</th>
                    <th>Expires At</th>
                  </tr>
                </thead>
                <tbody>
                  {!overview?.activeHolds?.length ? (
                    <tr>
                      <td colSpan={4} style={{ textAlign: 'center', color: 'var(--text-muted)' }}>
                        No active holds at this moment.
                      </td>
                    </tr>
                  ) : (
                    overview.activeHolds.map((hold) => (
                      <tr key={hold.id}>
                        <td>{hold.eventTitle}</td>
                        <td className="mono">{hold.seatNumber}</td>
                        <td>
                          {hold.userName} ({hold.userEmail})
                        </td>
                        <td>{formatDateTime(hold.expiresAt)}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
