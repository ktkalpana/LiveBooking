import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext.jsx';
import { ToastBanner } from '../components/ToastBanner.jsx';

export function RegisterPage() {
  const { register } = useAuth();
  const navigate = useNavigate();

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState(null);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      await register(name, email, password);
      navigate('/events', { replace: true });
    } catch (err) {
      setError({ type: 'error', message: err.message });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="auth-container card">
      <h1 style={{ fontSize: '1.6rem', marginBottom: '0.35rem' }}>Create your account</h1>
      <p style={{ color: 'var(--text-muted)', marginTop: 0, marginBottom: '1.25rem' }}>
        Reserve seats in real time with temporary holds and instant booking confirmation.
      </p>

      <ToastBanner notice={error} onDismiss={() => setError(null)} />

      <form className="form-grid" onSubmit={handleSubmit}>
        <div className="field">
          <label htmlFor="register-name">Full Name</label>
          <input
            id="register-name"
            type="text"
            className="input"
            required
            minLength={2}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Alex Rivera"
          />
        </div>

        <div className="field">
          <label htmlFor="register-email">Email</label>
          <input
            id="register-email"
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
          <label htmlFor="register-password">Password</label>
          <input
            id="register-password"
            type="password"
            className="input"
            required
            minLength={8}
            autoComplete="new-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="At least 8 characters"
          />
        </div>

        <button type="submit" className="btn btn-primary" disabled={submitting}>
          {submitting ? 'Creating account...' : 'Create account'}
        </button>
      </form>

      <p style={{ color: 'var(--text-muted)', fontSize: '0.9rem', marginTop: '1.15rem', marginBottom: 0 }}>
        Already have an account?{' '}
        <Link to="/login" style={{ color: 'var(--accent-primary)', fontWeight: 600 }}>
          Sign in
        </Link>
      </p>
    </div>
  );
}
