// Settings → Notify — who hears about what. Nothing in the system waits for a
// vote: when something happens that a team member asked to hear about, they
// get an email, and the log here shows everything the system raised, whether
// or not a mail service is connected yet.
import { useState } from 'react';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { useLoad, PageHeader, Modal, Field, Badge, EmptyState } from '../components/ui.jsx';
import { fmtDate, fmtMoney } from '../format.js';

const STATUS_KIND = { sent: 'ok', logged: 'info', failed: 'danger', nobody: 'muted' };
const STATUS_TEXT = { sent: 'sent', logged: 'logged, not mailed', failed: 'failed', nobody: 'nobody listening' };

const groups = (events) => {
  const out = [];
  for (const e of events) {
    let g = out.find((x) => x.name === e.group);
    if (!g) out.push((g = { name: e.group, events: [] }));
    g.events.push(e);
  }
  return out;
};

function RecipientForm({ initial, events, onClose, onSaved }) {
  const isNew = !initial.id;
  const [form, setForm] = useState({
    name: initial.name || '', email: initial.email || '',
    events: initial.events || events.filter((e) => e.default).map((e) => e.key),
    active: initial.active ?? 1,
  });
  const [error, setError] = useState(null);
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));
  const toggle = (key) => set('events', form.events.includes(key) ? form.events.filter((k) => k !== key) : [...form.events, key]);

  const submit = async (e) => {
    e.preventDefault();
    setError(null);
    try {
      await api(isNew ? '/notify/recipients' : `/notify/recipients/${initial.id}`, {
        method: isNew ? 'POST' : 'PUT',
        body: { name: form.name, email: form.email, events: form.events, active: !!form.active },
      });
      onSaved();
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <Modal title={isNew ? 'Add a person' : `Edit ${initial.name}`} onClose={onClose} size="lg">
      <form onSubmit={submit}>
        <div className="form-grid">
          <Field label="Name"><input className="input" value={form.name} onChange={(e) => set('name', e.target.value)} autoFocus /></Field>
          <Field label="Email"><input className="input" type="email" value={form.email} onChange={(e) => set('email', e.target.value)} /></Field>
        </div>
        <div className="section-label">Email them when…</div>
        <div className="check-groups">
          {groups(events).map((g) => (
            <div key={g.name} className="check-group">
              <div className="check-group-name">{g.name}</div>
              {g.events.map((e) => (
                <label key={e.key} className="check">
                  <input type="checkbox" checked={form.events.includes(e.key)} onChange={() => toggle(e.key)} />
                  <span>{e.label}{e.hint && <span className="dim"> — {e.hint}</span>}</span>
                </label>
              ))}
            </div>
          ))}
        </div>
        {!isNew && (
          <label className="check" style={{ marginTop: 10 }}>
            <input type="checkbox" checked={!!form.active} onChange={(e) => set('active', e.target.checked ? 1 : 0)} />
            <span>Active — untick to pause their emails without removing them</span>
          </label>
        )}
        {error && <div className="form-error">{error}</div>}
        <div className="modal-foot" style={{ padding: '10px 0 14px', borderTop: 'none' }}>
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn primary">{isNew ? 'Add' : 'Save'}</button>
        </div>
      </form>
    </Modal>
  );
}

const CHAT_NAMES = { slack: 'Slack', google: 'Google Chat', teams: 'Microsoft Teams', discord: 'Discord' };

// The team's chat channel: paste its incoming-webhook address, tick what it
// hears, send a test. Every message links back into the system.
function TeamChatCard({ settings, canEdit, onChanged, setNote }) {
  const { data: events } = useLoad(() => api('/notify/chat/events'));
  const [url, setUrl] = useState('');
  const [picked, setPicked] = useState(null);
  const chosen = picked ?? settings.chat_events ?? [];
  const toggle = (key) => setPicked(chosen.includes(key) ? chosen.filter((k) => k !== key) : [...chosen, key]);
  const save = async (body, done) => {
    setNote(null);
    try {
      await api('/notify/chat', { method: 'PUT', body });
      onChanged();
      done?.();
      setNote({ kind: 'ok', text: 'Saved.' });
    } catch (err) {
      setNote({ kind: 'error', text: err.message });
    }
  };
  const test = async () => {
    setNote(null);
    try {
      const r = await api('/notify/chat/test', { method: 'POST' });
      setNote({ kind: r.status === 'sent' ? 'ok' : 'error', text: r.status === 'sent' ? 'Sent — check the channel.' : r.error || 'Could not send.' });
    } catch (err) {
      setNote({ kind: 'error', text: err.message });
    }
  };
  const remove = async () => {
    if (!window.confirm('Disconnect the chat channel?')) return;
    await api('/notify/chat/webhook', { method: 'DELETE' });
    onChanged();
  };
  const groups = [];
  for (const e of events || []) {
    let g = groups.find((x) => x.name === e.group);
    if (!g) groups.push(g = { name: e.group, items: [] });
    g.items.push(e);
  }
  return (
    <section className="card" style={{ marginTop: 12 }}>
      <div className="card-title">
        Team chat {settings.chat_configured ? <Badge kind="ok">{CHAT_NAMES[settings.chat_kind] || 'connected'}</Badge> : <Badge kind="muted">not connected</Badge>}
      </div>
      <div className="card-body">
        <p className="guide-summary">
          Put the moments that matter where the team already talks — a new lead, a sample request, a quote won or lost — each
          with a link straight back to it. Works with Slack, Google Chat, Microsoft Teams and Discord: make an
          <strong> incoming webhook</strong> for the channel (in Slack: Apps → Incoming Webhooks; in Google Chat: the space → Apps &amp;
          integrations → Webhooks; in Teams: the channel → Workflows → “Post to a channel when a webhook request is received”) and paste its address here.
        </p>
        {canEdit && (
          <div className="field-row">
            <input className="input" type="password" autoComplete="off" spellCheck={false} style={{ maxWidth: 420 }} value={url} onChange={(e) => setUrl(e.target.value)}
              placeholder={settings.chat_configured ? 'Connected — paste a new address to replace it' : 'https://hooks.slack.com/services/…'} />
            <button className="btn" disabled={!url.trim()} onClick={() => save({ webhook_url: url }, () => setUrl(''))}>Connect</button>
            {settings.chat_configured && <button className="btn ghost" onClick={test}>Send a test</button>}
            {settings.chat_configured && <button className="btn ghost" onClick={remove}>Disconnect</button>}
          </div>
        )}
        <div className="chat-events">
          {groups.map((g) => (
            <div key={g.name}>
              <div className="section-label">{g.name}</div>
              {g.items.map((e) => (
                <label key={e.key} className="check-row">
                  <input type="checkbox" checked={chosen.includes(e.key)} disabled={!canEdit} onChange={() => toggle(e.key)} /> {e.label}
                </label>
              ))}
            </div>
          ))}
        </div>
        {canEdit && picked && <button className="btn" onClick={() => save({ events: picked }, () => setPicked(null))}>Save what the channel hears</button>}
      </div>
    </section>
  );
}

export default function Notify() {
  const { user, can } = useAuth();
  const canEdit = can('manager');
  const events = useLoad(() => api('/notify/events'));
  const people = useLoad(() => api('/notify/recipients'));
  const settings = useLoad(() => api('/notify/settings'));
  const log = useLoad(() => api('/notify/log'));
  const inbound = useLoad(() => (can('manager') ? api('/notify/inbound') : Promise.resolve(null)), []);
  // How the website last came in: signed by Vercel ('vercel', or 'vercel+key' when
  // it still sends the key too), with the key ('key'), or not yet (null).
  const siteVia = inbound.data?.website_via ?? null;
  const siteSigned = siteVia === 'vercel' || siteVia === 'vercel+key';
  const [editing, setEditing] = useState(null);
  const [figure, setFigure] = useState(null);
  const [bcc, setBcc] = useState(null); // the finance copy, while being edited
  const [testTo, setTestTo] = useState('');
  const [resendKey, setResendKey] = useState('');
  const [fromDraft, setFromDraft] = useState(null);
  const [note, setNote] = useState(null);

  // The log also holds the hub's own mails (a mention, a task, the digest) and sign-in links (never the link itself).
  const HUB_LABELS = { 'hub.mention': 'An @mention', 'hub.task': 'A task', digest: 'Morning digest', 'auth.link': 'A sign-in link', 'auth.email': 'An email changed', 'auth.password': 'A password changed after a link' };
  const labelOf = (key) => (events.data || []).find((e) => e.key === key)?.label || HUB_LABELS[key] || key;

  const saveFigure = async () => {
    setNote(null);
    try {
      await api('/notify/settings', { method: 'PUT', body: { spend_review_amount: Number(figure) } });
      settings.reload();
      setFigure(null);
      setNote({ kind: 'ok', text: 'Saved.' });
    } catch (err) {
      setNote({ kind: 'error', text: err.message });
    }
  };

  const saveBcc = async () => {
    setNote(null);
    try {
      await api('/notify/settings', { method: 'PUT', body: { document_email_bcc: String(bcc || '').trim() } });
      settings.reload();
      setBcc(null);
      setNote({ kind: 'ok', text: 'Saved.' });
    } catch (err) {
      setNote({ kind: 'error', text: err.message });
    }
  };

  // The Resend key is write-only: saved here, never shown again.
  const saveMail = async (body, done) => {
    setNote(null);
    try {
      await api('/notify/mail', { method: 'PUT', body });
      settings.reload();
      done();
      setNote({ kind: 'ok', text: body.resend_key ? 'Key saved — mail goes out from now on. Send yourself a test to check.' : 'Saved.' });
    } catch (err) {
      setNote({ kind: 'error', text: err.message });
    }
  };
  const removeMailKey = async () => {
    if (!window.confirm('Remove the Resend key? Notifications are logged, not mailed, until a key is saved again.')) return;
    setNote(null);
    try {
      await api('/notify/mail/key', { method: 'DELETE' });
      settings.reload();
    } catch (err) {
      setNote({ kind: 'error', text: err.message });
    }
  };

  const sendTest = async () => {
    setNote(null);
    try {
      const n = await api('/notify/test', { method: 'POST', body: { email: testTo } });
      log.reload();
      setNote({
        kind: n.status === 'failed' ? 'error' : 'ok',
        text: n.status === 'sent' ? `Sent to ${testTo}.`
          : n.status === 'logged' ? `Logged, not mailed — no mail service is connected yet (see below).`
            : n.error || 'Could not send.',
      });
    } catch (err) {
      setNote({ kind: 'error', text: err.message });
    }
  };

  const runSweep = async () => {
    setNote(null);
    try {
      const raised = await api('/notify/sweep', { method: 'POST' });
      log.reload();
      setNote({ kind: 'ok', text: raised.length ? `Raised ${raised.length} new notification${raised.length === 1 ? '' : 's'}.` : 'Nothing new to raise.' });
    } catch (err) {
      setNote({ kind: 'error', text: err.message });
    }
  };

  const remove = async (p) => {
    if (!window.confirm(`Remove ${p.name} from the list?`)) return;
    await api(`/notify/recipients/${p.id}`, { method: 'DELETE' });
    people.reload();
  };

  const error = events.error || people.error || settings.error || log.error;
  const mailOn = settings.data?.mail_configured;

  return (
    <>
      <PageHeader
        title="Notifications"
        sub="Who hears about what. Nothing waits for an approval — the people who asked get an email when it happens."
        actions={canEdit && <button className="btn primary" onClick={() => setEditing({})}>Add a person</button>}
      />
      {error && <div className="banner error">{error}</div>}
      {note && <div className={`banner ${note.kind === 'ok' ? 'ok' : 'error'}`}>{note.text}</div>}

      <div className="card table-wrap">
        <table className="table">
          <thead>
            <tr><th>Person</th><th>Hears about</th><th>Status</th>{canEdit && <th />}</tr>
          </thead>
          <tbody>
            {(people.data || []).map((p) => (
              <tr key={p.id}>
                <td>
                  <div className="strong">{p.name}</div>
                  <div className="cell-sub">{p.email}</div>
                </td>
                <td>
                  <div className="chips">
                    {p.events.length === 0 && <span className="dim">nothing yet</span>}
                    {p.events.map((k) => <span key={k} className="chip">{labelOf(k)}</span>)}
                  </div>
                </td>
                <td>{p.active ? <Badge kind="ok">active</Badge> : <Badge kind="muted">paused</Badge>}</td>
                {canEdit && (
                  <td className="row-actions">
                    <button className="btn small ghost" onClick={() => setEditing(p)}>Edit</button>
                    <button className="btn small ghost" onClick={() => remove(p)}>Remove</button>
                  </td>
                )}
              </tr>
            ))}
            {people.data && people.data.length === 0 && (
              <tr><td colSpan={4}><EmptyState>Nobody is listening yet. Add each team member and tick what they want to hear about.</EmptyState></td></tr>
            )}
          </tbody>
        </table>
      </div>

      <div className="notify-grid">
        <section className="card">
          <div className="card-title">Spend review figure</div>
          <div className="card-body">
            <p className="guide-summary">Spend logged at or over this amount emails whoever ticked <strong>Spend is logged over the review figure</strong>. It is a heads-up, not a gate — nothing waits for it.</p>
            <div className="field-row">
              <input className="input" type="number" min="0" step="1" style={{ maxWidth: 160 }} disabled={!canEdit}
                value={figure ?? settings.data?.spend_review_amount ?? ''} onChange={(e) => setFigure(e.target.value)} />
              {canEdit && <button className="btn" onClick={saveFigure} disabled={figure === null}>Save</button>}
              {settings.data && figure === null && <span className="dim">currently {fmtMoney(settings.data.spend_review_amount)}</span>}
            </div>
          </div>
        </section>

        <section className="card">
          <div className="card-title">Finance copy of customer emails</div>
          <div className="card-body">
            <p className="guide-summary">Every quote, invoice or data sheet a manager emails to a customer is blind-copied to this address, so finance keeps a copy. Leave it empty for none.</p>
            <div className="field-row">
              <input className="input" type="email" inputMode="email" style={{ maxWidth: 320 }} disabled={!canEdit} placeholder="finance@aragocorminerals.com"
                value={bcc ?? settings.data?.document_email_bcc ?? ''} onChange={(e) => setBcc(e.target.value)} />
              {canEdit && <button className="btn" onClick={saveBcc} disabled={bcc === null}>Save</button>}
              {settings.data && bcc === null && <span className="dim">{settings.data.document_email_bcc ? `currently ${settings.data.document_email_bcc}` : 'currently none'}</span>}
            </div>
          </div>
        </section>

        <section className="card">
          <div className="card-title">Mail service {settings.data && (mailOn ? <Badge kind="ok">connected</Badge> : <Badge kind="warn">not connected</Badge>)}</div>
          <div className="card-body">
            {settings.data && !mailOn && (
              <p className="guide-summary">
                No mail service is connected, so notifications are <strong>logged</strong> below rather than sent. To send them: at{' '}
                <a href="https://resend.com/api-keys" target="_blank" rel="noopener noreferrer">resend.com → API Keys</a> — the account the
                website’s form already sends through — create a key with <strong>Sending access</strong> and {can('admin') ? 'paste it here' : 'an admin pastes it here'}.
              </p>
            )}
            {mailOn && <p className="guide-summary">Notifications go out as email. Send yourself a test to check the address arrives.</p>}
            {/* An admin's: the key's holder can read every mail sent with it, sign-in links included. */}
            {canEdit && !can('admin') && settings.data && <p className="dim">An admin connects the mail service and sets the address it sends as.</p>}
            {can('admin') && settings.data && (
              <div className="mail-setup">
                {settings.data.mail_source === 'server' ? (
                  <div className="dim">The Resend key is set on the server.</div>
                ) : (
                  <div className="field-row">
                    <input className="input" type="password" autoComplete="off" spellCheck={false} style={{ maxWidth: 280 }}
                      placeholder={settings.data.mail_source === 'app' ? 'Key saved — paste a new one to replace it' : 'Resend key, re_…'}
                      value={resendKey} onChange={(e) => setResendKey(e.target.value)} />
                    <button className="btn" disabled={!resendKey.trim()} onClick={() => saveMail({ resend_key: resendKey }, () => setResendKey(''))}>Save key</button>
                    {settings.data.mail_source === 'app' && <button className="btn ghost" onClick={removeMailKey}>Remove key</button>}
                  </div>
                )}
                <div className="field-row">
                  <span className="dim">Sent as</span>
                  <input className="input" style={{ maxWidth: 380 }} disabled={settings.data.notify_from_fixed}
                    title="Mail is sent as this. It has to be at a domain verified in Resend."
                    value={fromDraft ?? settings.data.notify_from ?? ''} onChange={(e) => setFromDraft(e.target.value)} />
                  {!settings.data.notify_from_fixed && (
                    <button className="btn" disabled={fromDraft === null || !fromDraft.trim()} onClick={() => saveMail({ notify_from: fromDraft }, () => setFromDraft(null))}>Save sender</button>
                  )}
                </div>
              </div>
            )}
            {canEdit && (
              <div className="field-row">
                <input className="input" type="email" placeholder="you@aragocorminerals.com" style={{ maxWidth: 280 }}
                  value={testTo} onChange={(e) => setTestTo(e.target.value)} />
                <button className="btn" onClick={sendTest} disabled={!testTo}>Send a test</button>
                <button className="btn ghost" onClick={runSweep} title="Check now for requests left waiting, quotes with no answer, invoices past due and domains about to lapse — this also runs by itself every morning">Check for overdue things now</button>
              </div>
            )}
          </div>
        </section>
      </div>

      {canEdit && inbound.data && (
        <section className="card" style={{ marginTop: 12 }}>
          <div className="card-title">The website form</div>
          <div className="card-body">
            <p className="guide-summary">
              Every submission to the website’s contact form becomes a lead on <strong>Leads &amp; customers</strong>, with what they
              wrote on its timeline, and whoever ticked <strong>A new lead arrives</strong> gets an email. The key below is for any
              other form tool that can send a web request — Wix, Webflow, Zapier — as JSON or a plain form post.
            </p>
            <p className="guide-summary">
              {siteVia === 'vercel+key' ? (
                <>aragocorminerals.com needs no key — Vercel signs each of its requests — but it still sends <code>INTERNAL_LEADS_KEY</code>.
                  Delete that on Vercel (the project aragocor-buddy-finder → Settings → Environment Variables, from every environment),
                  redeploy, then press <strong>New key</strong>: any preview deployment could read the old one.</>
              ) : siteSigned ? (
                <>aragocorminerals.com needs no key: Vercel signs each of its requests, from the live site only, and it checks in by
                  itself each morning. If <code>INTERNAL_LEADS_KEY</code> is still set on Vercel from before, delete it there — from every
                  environment — redeploy, then press <strong>New key</strong>: any preview deployment could read the old one.</>
              ) : siteVia === 'key' ? (
                <>aragocorminerals.com last came in with this key — <code>INTERNAL_LEADS_KEY</code> on Vercel — not signed by Vercel.
                  After <strong>New key</strong>, put the new one there too, for Production only, and redeploy, or its leads stop arriving.</>
              ) : (
                <>aragocorminerals.com needs no key once Vercel signs its requests — it checks in by itself each morning, and
                  Settings → Launch checklist ticks when it does.</>
              )}
            </p>
            <dl className="kv">
              <dt>Post to</dt><dd><code>{inbound.data.url}</code></dd>
              <dt>Key</dt>
              <dd>
                <code>{inbound.data.key}</code>{' '}
                <button className="btn small ghost" onClick={async () => {
                  try { await navigator.clipboard.writeText(inbound.data.key); setNote({ kind: 'ok', text: 'Key copied.' }); } catch { setNote({ kind: 'error', text: 'Could not copy — select the key and copy it instead.' }); }
                }}>Copy</button>
                <span className="dim"> — as the header <code>X-Inbound-Key</code>, or <code>?key=</code> on the address</span>
              </dd>
              <dt>Fields</dt><dd style={{ fontWeight: 400 }}><code>company</code>, <code>name</code>, <code>email</code>, <code>phone</code>, <code>message</code>, <code>segment</code>, <code>website</code> — any it has; a company name, an email or a person’s name is enough.</dd>
            </dl>
            <div className="field-row">
              <button className="btn ghost" onClick={async () => {
                if (!window.confirm(siteSigned
                  ? 'Make a new key? Any other form tool that sends here has to be given it, or its submissions stop arriving. The website does not need it — Vercel signs its requests.'
                  : siteVia === 'key'
                    ? 'Make a new key? The website last came in with this one: put the new key in INTERNAL_LEADS_KEY on Vercel and redeploy, or its leads stop arriving. Any other form tool that sends here has to be given it too.'
                    : 'Make a new key? Any form tool that sends here has to be given it, or its submissions stop arriving — the website too, if it has INTERNAL_LEADS_KEY on Vercel.')) return;
                await api('/notify/inbound/rotate', { method: 'POST', body: {} });
                inbound.reload();
              }}>New key</button>
            </div>
          </div>
        </section>
      )}

      {settings.data && <TeamChatCard settings={settings.data} canEdit={canEdit} onChanged={settings.reload} setNote={setNote} />}

      <div className="locker-head"><h2>Recent notifications <span className="count">{log.data?.length ?? ''}</span></h2></div>
      <div className="card table-wrap">
        <table className="table">
          <thead><tr><th>When</th><th>What</th><th>To</th><th>Status</th></tr></thead>
          <tbody>
            {(log.data || []).map((n) => (
              <tr key={n.id} title={n.body}>
                <td className="dim nowrap">{fmtDate(n.created_at)}</td>
                <td>
                  <div className="strong">{n.subject}</div>
                  <div className="cell-sub">{labelOf(n.event)}</div>
                </td>
                <td className="dim" style={{ maxWidth: 260 }}>{n.to_emails.length ? n.to_emails.join(', ') : '—'}</td>
                <td>
                  <Badge kind={STATUS_KIND[n.status]} title={n.error || undefined}>{STATUS_TEXT[n.status]}</Badge>
                  {n.error && <div className="cell-sub">{n.error}</div>}
                </td>
              </tr>
            ))}
            {log.data && log.data.length === 0 && <tr><td colSpan={4}><EmptyState>Nothing has been raised yet.</EmptyState></td></tr>}
          </tbody>
        </table>
      </div>

      {editing && events.data && (
        <RecipientForm initial={editing} events={events.data} onClose={() => setEditing(null)}
          onSaved={() => { setEditing(null); people.reload(); }} />
      )}
      {!canEdit && user && <p className="dim small" style={{ marginTop: 10 }}>Managers add people and change the figure.</p>}
    </>
  );
}
