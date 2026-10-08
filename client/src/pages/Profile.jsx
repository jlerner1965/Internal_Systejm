// Your profile — where your reminders and morning email go. The phone and
// "what you do" fields went with the Team board's directory (James, 8 Oct
// 2026); what was typed there is kept and saved back unchanged.
import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { useLoad, PageHeader, Field, Icon } from '../components/ui.jsx';
import { refreshPeople } from '../components/hub.jsx';

// Put the system on a phone's home screen or a computer's dock (the web
// manifest and public/sw.js): the steps for each, and the browser's own
// Install button when it offers one (main.jsx keeps the offer).
function InstallCard() {
  const [offer, setOffer] = useState(() => window.__installPrompt || null);
  const [installed, setInstalled] = useState(false);
  useEffect(() => {
    const offered = () => setOffer(window.__installPrompt || null);
    const done = () => { setInstalled(true); setOffer(null); };
    window.addEventListener('installable', offered);
    window.addEventListener('appinstalled', done);
    return () => { window.removeEventListener('installable', offered); window.removeEventListener('appinstalled', done); };
  }, []);
  const standalone = window.matchMedia?.('(display-mode: standalone)').matches || window.navigator.standalone === true;
  const install = async () => {
    offer.prompt();
    const { outcome } = await offer.userChoice;
    if (outcome === 'accepted') setInstalled(true);
    window.__installPrompt = null;
    setOffer(null);
  };
  return (
    <section className="card install-card">
      <div className="card-title">
        <span className="card-title-main"><Icon name="download" size={15} />On your phone</span>
        <span className="hint">{standalone || installed ? 'installed' : 'opens like an app'}</span>
      </div>
      <div className="card-body">
        {standalone
          ? <p className="guide-summary">You are in the installed app — its icon is on your home screen.</p>
          : (
            <>
              <p className="guide-summary">
                Put AragoCor on your home screen: it opens full screen, straight to your dashboard — log a call from the
                car, check a quote at a trade show.
              </p>
              {offer && <button className="btn primary" onClick={install}>Install the app</button>}
              <ul className="ga-steps">
                <li><strong>iPhone or iPad:</strong> open this page in Safari, tap Share, then <strong>Add to Home Screen</strong>.</li>
                <li><strong>Android:</strong> in Chrome, tap ⋮, then <strong>Install app</strong> (or <strong>Add to Home screen</strong>).</li>
                <li><strong>Computer:</strong> in Chrome or Edge, the install icon at the right of the address bar.</li>
              </ul>
            </>
          )}
      </div>
    </section>
  );
}

export default function Profile() {
  const { user } = useAuth();
  const { data, error, reload } = useLoad(() => api('/people/me'));
  const [form, setForm] = useState(null);
  const [note, setNote] = useState(null);
  // A new email takes the current password (it is where a sign-in link goes),
  // except just after signing in by a link.
  const [currentPw, setCurrentPw] = useState('');
  // The server's say, when the 15 minutes after a link ran out with the page open.
  const [askPassword, setAskPassword] = useState(false);
  useEffect(() => {
    if (data && !form) setForm({ email: data.email || '', phone: data.phone || '', title: data.title || '', email_mentions: data.email_mentions, digest: data.digest });
  }, [data, form]);
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));
  const emailChanged = !!form && !!data && form.email.trim().toLowerCase() !== (data.email || '').toLowerCase();
  const needsPassword = emailChanged && (askPassword || !user.new_password_without_current);
  const save = async (e) => {
    e.preventDefault();
    setNote(null);
    try {
      await api('/people/me', { method: 'PUT', body: emailChanged ? { ...form, current_password: currentPw } : form });
      setCurrentPw('');
      reload();
      refreshPeople();
      setNote({ ok: true, text: 'Saved.' });
    } catch (err) {
      if (err.status === 400 && /current password/.test(err.message)) setAskPassword(true);
      setNote({ ok: false, text: err.message });
    }
  };
  return (
    <>
      <PageHeader title="Your profile" sub={`${user.full_name} · @${user.username}`} />
      {error && <div className="banner error">{error}</div>}
      {form && (
        <form className="card card-body" style={{ maxWidth: 560 }} onSubmit={save}>
          <Field label="Email" hint="Where your reminders and morning email go">
            <input className="input" type="email" value={form.email} onChange={(e) => set('email', e.target.value)} placeholder="you@aragocorminerals.com" />
          </Field>
          {needsPassword && (
            <Field label="Current password" hint="Your email is where a sign-in link goes, so changing it takes your password. The old address is told.">
              <input className="input" type="password" value={currentPw} onChange={(e) => setCurrentPw(e.target.value)} autoComplete="current-password" />
            </Field>
          )}
          <label className="check-row"><input type="checkbox" checked={form.email_mentions} onChange={(e) => set('email_mentions', e.target.checked)} /> Email me the reminders that land in my Inbox: a website enquiry nobody has answered, sample feedback that is late</label>
          <label className="check-row"><input type="checkbox" checked={form.digest} onChange={(e) => set('digest', e.target.checked)} /> A morning email with my follow-ups, leads going quiet and what is unread — only on days there is something</label>
          {note && <div className={note.ok ? 'form-ok' : 'form-error'}>{note.text}</div>}
          <div className="field-row" style={{ marginTop: 10 }}><button className="btn primary" type="submit">Save</button></div>
        </form>
      )}
      <InstallCard />
    </>
  );
}
