import { useMemo } from 'react';
import { formatCurrency } from '../api/client.js';

export function SeatGrid({ seats, selectedSeatIds, currentUserId, onToggleSeat }) {
  const rows = useMemo(() => {
    const grouped = new Map();
    for (const seat of seats || []) {
      if (!grouped.has(seat.rowLabel)) {
        grouped.set(seat.rowLabel, []);
      }
      grouped.get(seat.rowLabel).push(seat);
    }
    return Array.from(grouped.entries()).sort((a, b) => a[0].localeCompare(b[0]));
  }, [seats]);

  const getSeatState = (seat) => {
    if (seat.status === 'booked') return 'booked';
    if (seat.status === 'held') {
      return currentUserId && seat.heldByUserId === currentUserId ? 'held-mine' : 'held-other';
    }
    if (selectedSeatIds.includes(seat.id)) return 'selected';
    return 'available';
  };

  return (
    <div>
      <div className="stage-banner">Stage / Main Screen</div>

      <div className="seat-legend" aria-label="Seat legend">
        <span className="legend-item">
          <span className="legend-swatch available" />
          Available
        </span>
        <span className="legend-item">
          <span className="legend-swatch selected" />
          Selected
        </span>
        <span className="legend-item">
          <span className="legend-swatch held-mine" />
          Held by you
        </span>
        <span className="legend-item">
          <span className="legend-swatch held-other" />
          Held by others
        </span>
        <span className="legend-item">
          <span className="legend-swatch booked" />
          Booked
        </span>
      </div>

      <div className="seat-rows" role="grid" aria-label="Event seat map">
        {rows.map(([rowLabel, rowSeats]) => (
          <div className="seat-row" key={rowLabel} role="row">
            <span className="row-label" aria-hidden="true">
              {rowLabel}
            </span>
            <div className="row-seats">
              {rowSeats.map((seat) => {
                const visualState = getSeatState(seat);
                const isVip = rowLabel === 'A' || rowLabel === 'B';
                const isDisabled = visualState === 'booked' || visualState === 'held-other';
                const stateLabel =
                  visualState === 'held-mine'
                    ? 'Held by you'
                    : visualState === 'held-other'
                      ? 'Held by another guest'
                      : visualState === 'booked'
                        ? 'Booked'
                        : visualState === 'selected'
                          ? 'Selected'
                          : 'Available';

                return (
                  <button
                    key={seat.id}
                    type="button"
                    disabled={isDisabled}
                    onClick={() => onToggleSeat(seat)}
                    className={`seat-btn ${visualState} ${isVip ? 'vip' : ''}`}
                    title={`Seat ${seat.seatNumber} — ${formatCurrency(seat.priceCents)} (${stateLabel})`}
                    aria-label={`Seat ${seat.seatNumber}, ${formatCurrency(seat.priceCents)}, ${stateLabel}`}
                  >
                    {seat.seatNumber}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
