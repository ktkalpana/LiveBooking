import { Link, NavLink, useNavigate } from 'react-router-dom';
import { LogOut, ShieldCheck, User } from 'lucide-react';
import { useAuth } from '../context/AuthContext.jsx';

export function Navbar() {
  const { user, isAuthenticated, isAdmin, logout } = useAuth();
  const navigate = useNavigate();

  const handleLogout = () => {
    logout();
    navigate('/events');
  };

  return (
    <header className="navbar">
      <div className="navbar-inner">
        <div style={{ display: 'flex', alignItems: 'center', gap: '1.25rem', flexWrap: 'wrap' }}>
          <Link to="/events" className="brand">
            <span className="brand-mark" aria-hidden="true">
              <svg viewBox="0 0 40 40" width="36" height="36">
                <rect width="40" height="40" rx="10" fill="#172B42" />
                <rect x="8.5" y="8.5" width="6.5" height="6.5" rx="1.8" fill="#FFF680" />
                <rect x="16.75" y="8.5" width="6.5" height="6.5" rx="1.8" fill="#334E68" />
                <rect x="25" y="8.5" width="6.5" height="6.5" rx="1.8" fill="#C0EAFF" />
                <rect x="8.5" y="16.75" width="6.5" height="6.5" rx="1.8" fill="#FFF680" />
                <rect x="16.75" y="16.75" width="6.5" height="6.5" rx="1.8" fill="#334E68" />
                <rect x="25" y="16.75" width="6.5" height="6.5" rx="1.8" fill="#334E68" />
                <rect x="8.5" y="25" width="6.5" height="6.5" rx="1.8" fill="#E0EF70" />
                <rect x="16.75" y="25" width="6.5" height="6.5" rx="1.8" fill="#E0EF70" />
                <rect x="25" y="25" width="6.5" height="6.5" rx="1.8" fill="#ED9AC1" />
              </svg>
            </span>
            <span>LiveBook</span>
          </Link>

          <nav className="nav-links" aria-label="Primary Navigation">
            <NavLink
              to="/events"
              className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}
            >
              Events
            </NavLink>
            {isAuthenticated && (
              <NavLink
                to="/my-bookings"
                className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}
              >
                My Bookings
              </NavLink>
            )}
            {isAdmin && (
              <NavLink
                to="/admin"
                className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}
              >
                Admin Dashboard
              </NavLink>
            )}
          </nav>
        </div>

        <div className="nav-auth">
          {isAuthenticated ? (
            <>
              <span className="user-pill">
                {isAdmin ? <ShieldCheck size={15} /> : <User size={15} />}
                <span>{user.name}</span>
                <span className={`role-badge ${user.role}`}>{user.role}</span>
              </span>
              <button type="button" className="btn btn-secondary btn-sm" onClick={handleLogout}>
                <LogOut size={14} />
                Sign out
              </button>
            </>
          ) : (
            <>
              <Link to="/login" className="btn btn-secondary btn-sm">
                Sign in
              </Link>
              <Link to="/register" className="btn btn-primary btn-sm">
                Create account
              </Link>
            </>
          )}
        </div>
      </div>
    </header>
  );
}
