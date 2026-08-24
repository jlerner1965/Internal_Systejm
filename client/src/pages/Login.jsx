import { useState } from 'react';
import { Navigate } from 'react-router-dom';
import { useAuth } from '../auth.jsx';
import { Field } from '../components/ui.jsx';

export default function Login() {
  const { user, login } = useAuth();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  if (user) return <Navigate to="/" replace />;

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await login(username, password);
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  return (
    <div className="login-page">
      <div className="login-card">
        <div className="login-brand">
          <div className="brand-mark">
            <svg width="24" height="24" viewBox="0 0 32 32" aria-hidden="true">
              <path d="M8 24 L16 6 L24 24 Z" fill="#b45326" />
              <path d="M12.5 24 L16 16.5 L19.5 24 Z" fill="#f4f5f7" />
            </svg>
          </div>
          <div>
            <div className="brand-name">ARAGOCOR</div>
            <div className="brand-sub">MINERALS · INTERNAL SYSTEM</div>
          </div>
        </div>
        <form onSubmit={submit}>
          <Field label="Username">
            <input className="input" value={username} onChange={(e) => setUsername(e.target.value)} autoFocus autoComplete="username" />
          </Field>
          <Field label="Password">
            <input className="input" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" />
          </Field>
          {error && <div className="form-error">{error}</div>}
          <button className="btn primary" type="submit" disabled={busy} style={{ width: '100%', justifyContent: 'center', padding: '9px' }}>
            {busy ? 'Signing in…' : 'Sign in'}
          </button>
        </form>
        <div className="demo-creds">
          <strong>Demo accounts</strong> (change after first login):<br />
          <code>admin / admin123</code> · <code>mtorres / manager123</code> · <code>jperez / staff123</code>
        </div>
      </div>
    </div>
  );
}
