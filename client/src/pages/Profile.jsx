// Your profile — where your mentions, tasks and morning email go, and how
// the team reaches you.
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
  const { data, error } = useLoad(() => api('/people/me'));
  const [form, setForm] = useState(null);
  const [note, setNote] = useState(null);
  useEffect(() => {
    if (data && !form) setForm({ email: data.email || '', phone: data.phone || '', title: data.title || '', email_mentions: data.email_mentions, digest: data.digest });
  }, [data, form]);
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));
  const save = async (e) => {
    e.preventDefault();
    setNote(null);
    try {
      await api('/people/me', { method: 'PUT', body: form });
      refreshPeople();
      setNote({ ok: true, text: 'Saved.' });
    } catch (err) {
      setNote({ ok: false, text: err.message });
    }
  };
  return (
    <>
      <PageHeader title="Your profile" sub={`${user.full_name} · @${user.username} — teammates mention you as @${user.username}`} />
      {error && <div className="banner error">{error}</div>}
      {form && (
        <form className="card card-body" style={{ maxWidth: 560 }} onSubmit={save}>
          <Field label="Email" hint="Where your mentions, tasks and morning email go">
            <input className="input" type="email" value={form.email} onChange={(e) => set('email', e.target.value)} placeholder="you@aragocorminerals.com" />
          </Field>
          <div className="form-grid">
            <Field label="Phone" hint="Shown to the team"><input className="input" value={form.phone} onChange={(e) => set('phone', e.target.value)} /></Field>
            <Field label="What you do" hint="Shown to the team"><input className="input" value={form.title} onChange={(e) => set('title', e.target.value)} placeholder="Sales, aquaculture accounts" /></Field>
          </div>
          <label className="check-row"><input type="checkbox" checked={form.email_mentions} onChange={(e) => set('email_mentions', e.target.checked)} /> Email me when someone @mentions me or gives me a task</label>
          <label className="check-row"><input type="checkbox" checked={form.digest} onChange={(e) => set('digest', e.target.checked)} /> A morning email with my tasks, follow-ups and what is unread — only on days there is something</label>
          {note && <div className={note.ok ? 'form-ok' : 'form-error'}>{note.text}</div>}
          <div className="field-row" style={{ marginTop: 10 }}><button className="btn primary" type="submit">Save</button></div>
        </form>
      )}
      <InstallCard />
    </>
  );
}
