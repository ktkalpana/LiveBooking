import { describe, expect, it, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { SeatGrid } from '../src/components/SeatGrid.jsx';
import { HoldTimerBar } from '../src/components/HoldTimerBar.jsx';
import { ToastBanner } from '../src/components/ToastBanner.jsx';
import { ProtectedRoute } from '../src/components/ProtectedRoute.jsx';
import * as AuthContextModule from '../src/context/AuthContext.jsx';

describe('SeatGrid', () => {
  const sampleSeats = [
    {
      id: 'seat-1',
      seatNumber: 'A1',
      rowLabel: 'A',
      colNumber: 1,
      status: 'available',
      priceCents: 6300,
      heldByUserId: null,
    },
    {
      id: 'seat-2',
      seatNumber: 'A2',
      rowLabel: 'A',
      colNumber: 2,
      status: 'held',
      priceCents: 6300,
      heldByUserId: 'user-1',
    },
    {
      id: 'seat-3',
      seatNumber: 'A3',
      rowLabel: 'A',
      colNumber: 3,
      status: 'held',
      priceCents: 6300,
      heldByUserId: 'user-2',
    },
    {
      id: 'seat-4',
      seatNumber: 'A4',
      rowLabel: 'A',
      colNumber: 4,
      status: 'booked',
      priceCents: 6300,
      heldByUserId: null,
    },
  ];

  it('renders seat states and disables booked and other-user held seats', () => {
    const onToggle = vi.fn();

    render(
      <SeatGrid
        seats={sampleSeats}
        selectedSeatIds={[]}
        currentUserId="user-1"
        onToggleSeat={onToggle}
      />
    );

    const a1 = screen.getByRole('button', { name: /Seat A1/i });
    const a2 = screen.getByRole('button', { name: /Seat A2/i });
    const a3 = screen.getByRole('button', { name: /Seat A3/i });
    const a4 = screen.getByRole('button', { name: /Seat A4/i });

    expect(a1).toBeEnabled();
    expect(a1).toHaveClass('available');
    expect(a2).toHaveClass('held-mine');
    expect(a3).toBeDisabled();
    expect(a3).toHaveClass('held-other');
    expect(a4).toBeDisabled();
    expect(a4).toHaveClass('booked');

    fireEvent.click(a1);
    expect(onToggle).toHaveBeenCalledTimes(1);
    expect(onToggle).toHaveBeenCalledWith(sampleSeats[0]);
  });
});

describe('HoldTimerBar', () => {
  it('invokes onExpired when timestamp is already elapsed', () => {
    const onExpired = vi.fn();
    const past = new Date(Date.now() - 2000).toISOString();

    render(<HoldTimerBar earliestExpiresAt={past} onExpired={onExpired} />);
    expect(screen.getByText('00:00')).toBeInTheDocument();
    expect(onExpired).toHaveBeenCalledTimes(1);
  });
});

describe('ToastBanner', () => {
  it('renders alert message and supports dismissal', () => {
    const onDismiss = vi.fn();

    render(
      <ToastBanner
        notice={{ type: 'error', message: 'Seat A1 is currently held by another user' }}
        onDismiss={onDismiss}
      />
    );

    expect(screen.getByRole('alert')).toHaveTextContent(
      'Seat A1 is currently held by another user'
    );
    fireEvent.click(screen.getByRole('button', { name: /Dismiss message/i }));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });
});

describe('ProtectedRoute', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('redirects unauthenticated visitors to login', () => {
    vi.spyOn(AuthContextModule, 'useAuth').mockReturnValue({
      isAuthenticated: false,
      isAdmin: false,
      loading: false,
    });

    render(
      <MemoryRouter initialEntries={['/admin']}>
        <Routes>
          <Route
            path="/admin"
            element={
              <ProtectedRoute requireAdmin>
                <div>Admin Secret</div>
              </ProtectedRoute>
            }
          />
          <Route path="/login" element={<div>Login Page</div>} />
        </Routes>
      </MemoryRouter>
    );

    expect(screen.getByText('Login Page')).toBeInTheDocument();
  });

  it('redirects non-admin users away from admin routes', () => {
    vi.spyOn(AuthContextModule, 'useAuth').mockReturnValue({
      isAuthenticated: true,
      isAdmin: false,
      loading: false,
    });

    render(
      <MemoryRouter initialEntries={['/admin']}>
        <Routes>
          <Route
            path="/admin"
            element={
              <ProtectedRoute requireAdmin>
                <div>Admin Secret</div>
              </ProtectedRoute>
            }
          />
          <Route path="/events" element={<div>Events Public Page</div>} />
        </Routes>
      </MemoryRouter>
    );

    expect(screen.getByText('Events Public Page')).toBeInTheDocument();
  });
});
