import { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext.jsx';
import { ToastBanner } from '../components/ToastBanner.jsx';

export function LoginPage() {
  const { login } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const redirectTo = location.state?.from || '/events';

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState(null);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      await login(email, password);
      navigate(redirectTo, { replace: true });
    } catch (err) {
      setError({ type: 'error', message: err.message });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="auth-container card">
      <h1 style={{ fontSize: '1.6rem', marginBottom: '0.35rem' }}>Sign in to LiveBook</h1>
      <p style={{ color: 'var(--text-muted)', marginTop: 0, marginBottom: '1.25rem' }}>
        Access your holds, confirm seat bookings, or open the administrator console.
      </p>

      <ToastBanner notice={error} onDismiss={() => setError(null)} />

      <form className="form-grid" onSubmit={handleSubmit}>
        <div className="field">
          <label htmlFor="login-email">Email</label>
          <input
            id="login-email"
            type="email"
            className="input"
            required
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@example.com"
          />
        </div>

        <div className="field">
          <label htmlFor="login-password">Password</label>
          <input
            id="login-password"
            type="password"
            className="input"
            required
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Minimum 8 characters"
          />
        </div>

        <button type="submit" className="btn btn-primary" disabled={submitting}>
          {submitting ? 'Signing in...' : 'Sign in'}
        </button>
      </form>

      <p style={{ color: 'var(--text-muted)', fontSize: '0.9rem', marginTop: '1.15rem', marginBottom: 0 }}>
        New to LiveBook?{' '}
        <Link to="/register" style={{ color: 'var(--accent-primary)', fontWeight: 600 }}>
          Create an account
        </Link>
      </p>
    </div>
  );
}
