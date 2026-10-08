// Where an email sign-in link lands (worker/src/sign-in-links.js). The code is
// in the address's #fragment, which never reaches a server; it is read once,
// taken out of the address bar, and spent only when the button is pressed, so
// a mail scanner that opens the link uses nothing up. Signed in, the person
// is asked to choose a new password (Layout's password window, without the
// old one).
import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../auth.jsx';
import brandLogo from '../assets/aragocor-logo.png';

const fromHash = (hash, key) => new URLSearchParams(String(hash).replace(/^#/, '')).get(key) || '';

export default function SignInLink() {
  const { signInWithLink } = useAuth();
  const navigate = useNavigate();
  const [code] = useState(() => fromHash(window.location.hash, 't'));
  // Whose account the link is for, as the email wrote it; only shown, never trusted.
  const [account] = useState(() => fromHash(window.location.hash, 'u'));
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (window.location.hash) window.history.replaceState(null, '', window.location.pathname);
  }, []);

  const go = async () => {
    setBusy(true);
    setError(null);
    try {
      await signInWithLink(code);
      navigate('/', { replace: true, state: { newPassword: true } });
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  return (
    <div className="login-page">
      <div className="login-card">
        <div className="login-brand">
          <img className="brand-logo" src={brandLogo} alt="AragoCor Minerals" />
          <div className="brand-sub">Internal Operations System</div>
        </div>
        {code ? (
          <>
            <p>
              {account ? <>This link signs you in as <strong>{account}</strong>, once.</> : 'This link signs you in once.'}
              {' '}You then have 15 minutes to choose a new password without the old one.
            </p>
            {account && <p className="dim">Not your account? Close this page: a link signs in as whoever it was sent for.</p>}
            {error && <div className="form-error">{error}</div>}
            <button className="btn primary" type="button" onClick={go} disabled={busy || !!error} style={{ width: '100%', justifyContent: 'center', padding: '9px' }}>
              {busy ? 'Signing in…' : 'Sign in'}
            </button>
          </>
        ) : (
          <div className="form-error">This link is incomplete. Copy the whole link from the email, or ask for a new one.</div>
        )}
        <p className="dim" style={{ marginTop: 14 }}><Link to="/login">Back to the sign-in page</Link></p>
      </div>
    </div>
  );
}
