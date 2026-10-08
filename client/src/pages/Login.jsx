import { useEffect, useState } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '../auth.jsx';
import { api } from '../api.js';
import { Field } from '../components/ui.jsx';
import brandLogo from '../assets/aragocor-logo.png';

export default function Login() {
  const { user, login, expired } = useAuth();
  const location = useLocation();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  // Forgot the password: a sign-in link by email, once mail is set up.
  const [forgot, setForgot] = useState(false);
  const [linksOn, setLinksOn] = useState(false);
  const [who, setWho] = useState('');
  const [linkNote, setLinkNote] = useState(null);
  useEffect(() => {
    api('/auth/options').then((o) => setLinksOn(!!o.sign_in_links)).catch(() => setLinksOn(false));
  }, []);

  // Back to the page they were on when the session ended — only ever a path
  // inside this app.
  const from = location.state?.from;
  const back = typeof from === 'string' && from.startsWith('/') && !from.startsWith('//') ? from : '/';
  if (user) return <Navigate to={back} replace />;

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

  const askForLink = async (e) => {
    e.preventDefault();
    setBusy(true);
    setLinkNote(null);
    try {
      const r = await api('/auth/link-request', { method: 'POST', body: { who } });
      setLinkNote({ ok: true, text: r.message });
    } catch (err) {
      setLinkNote({ ok: false, text: err.message });
    }
    setBusy(false);
  };

  if (forgot) {
    return (
      <div className="login-page">
        <div className="login-card">
          <div className="login-brand">
            <img className="brand-logo" src={brandLogo} alt="AragoCor Minerals" />
            <div className="brand-sub">Internal Operations System</div>
          </div>
          {linksOn ? (
            <form onSubmit={askForLink}>
              <p>We will email a sign-in link to the address on your profile. It works once, within 15 minutes, and then you can choose a new password.</p>
              <Field label="Your username or email">
                <input className="input" value={who} onChange={(e) => setWho(e.target.value)} autoFocus autoComplete="username" />
              </Field>
              {linkNote && <div className={linkNote.ok ? 'form-ok' : 'form-error'}>{linkNote.text}</div>}
              <button className="btn primary" type="submit" disabled={busy || !who.trim() || linkNote?.ok} style={{ width: '100%', justifyContent: 'center', padding: '9px' }}>
                {busy ? 'Sending…' : 'Email me a sign-in link'}
              </button>
            </form>
          ) : (
            <p>An admin can set a new password for you on Settings → Users & Access. Email sign-in links work once the system's email is set up.</p>
          )}
          <p className="dim" style={{ marginTop: 14 }}>
            <button type="button" className="btn ghost small" onClick={() => { setForgot(false); setLinkNote(null); }}>Back to sign in</button>
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="login-page">
      <div className="login-card">
        <div className="login-brand">
          <img className="brand-logo" src={brandLogo} alt="AragoCor Minerals" />
          <div className="brand-sub">Internal Operations System</div>
        </div>
        <form onSubmit={submit}>
          {expired && (
            <div className="banner warn">Your session ended. Sign in again to carry on where you were — anything not saved needs entering again.</div>
          )}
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
          <p className="dim" style={{ marginTop: 12, textAlign: 'center' }}>
            <button type="button" className="btn ghost small" onClick={() => { setForgot(true); setError(null); }}>Forgot your password?</button>
          </p>
        </form>
      </div>
    </div>
  );
}
