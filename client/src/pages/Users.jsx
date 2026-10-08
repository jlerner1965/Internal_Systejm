import { useState } from 'react';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { useLoad, PageHeader, Modal, Field, SelectInput, Badge, EmptyState, Icon } from '../components/ui.jsx';
import { fmtDate, todayISO, personName } from '../format.js';

const ROLE_OPTIONS = [
  { value: 'admin', label: 'Admin — full access, user management, expense overrides' },
  { value: 'manager', label: 'Manager — edit data, approve orders/invoices/expenses' },
  { value: 'staff', label: 'Staff — day-to-day data entry' },
];
const ROLE_KIND = { admin: 'accent', manager: 'info', staff: 'muted' };

function UserForm({ initial, profile, onClose, onSaved }) {
  const isNew = !initial.id;
  // Your own email changes on Your profile, which asks for your password.
  const isMe = !!initial.id && initial.id === useAuth().user?.id;
  const [form, setForm] = useState({
    username: initial.username || '', full_name: initial.full_name || '',
    role: initial.role || 'staff', active: initial.active ?? 1, password: '', email: profile?.email || '',
  });
  const [error, setError] = useState(null);
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));

  const submit = async (e) => {
    e.preventDefault();
    setError(null);
    try {
      let id = initial.id;
      if (isNew) {
        id = (await api('/users', {
          method: 'POST',
          body: { username: form.username, full_name: form.full_name, role: form.role, password: form.password },
        })).id;
      } else {
        await api(`/users/${initial.id}`, {
          method: 'PUT',
          body: { full_name: form.full_name, role: form.role, active: !!form.active },
        });
      }
      // Their email is where their reminders and morning summary go.
      if (!isMe && (form.email || '') !== (profile?.email || '')) {
        await api(`/people/${id}`, { method: 'PUT', body: { ...(profile || {}), email: form.email } });
      }
      onSaved();
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <Modal title={isNew ? 'New user' : `Edit ${initial.username}`} onClose={onClose}>
      <form onSubmit={submit}>
        {isNew ? (
          <Field label="Username" hint="3–32 characters; letters, numbers, . _ -">
            <input className="input" value={form.username} onChange={(e) => set('username', e.target.value)} autoFocus />
          </Field>
        ) : (
          <Field label="Username"><input className="input" value={form.username} disabled /></Field>
        )}
        <Field label="Full name"><input className="input" value={form.full_name} onChange={(e) => set('full_name', e.target.value)} /></Field>
        <Field label="Email" hint={isMe ? 'Yours changes on Your profile, which asks for your password' : 'Where their reminders and morning summary go — they can change it on their profile. Their old address is told.'}>
          <input className="input" type="email" value={form.email} onChange={(e) => set('email', e.target.value)} placeholder="name@aragocorminerals.com" disabled={isMe} />
        </Field>
        <Field label="Role"><SelectInput value={form.role} onChange={(v) => set('role', v)} options={ROLE_OPTIONS} /></Field>
        {isNew ? (
          <Field label="Password" hint="12 characters or more, not a common password, not the username">
            <input className="input" type="password" value={form.password} onChange={(e) => set('password', e.target.value)} />
          </Field>
        ) : (
          <Field label="Status">
            <SelectInput value={String(form.active)} onChange={(v) => set('active', Number(v))}
              options={[{ value: '1', label: 'Active' }, { value: '0', label: 'Deactivated (cannot sign in)' }]} />
          </Field>
        )}
        {error && <div className="form-error">{error}</div>}
        <div className="modal-foot" style={{ padding: '4px 0 14px', borderTop: 'none' }}>
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn primary">{isNew ? 'Create user' : 'Save changes'}</button>
        </div>
      </form>
    </Modal>
  );
}

function ResetPasswordModal({ user, onClose }) {
  const [password, setPassword] = useState('');
  const [error, setError] = useState(null);
  const [done, setDone] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    setError(null);
    try {
      await api(`/users/${user.id}/password`, { method: 'PUT', body: { password } });
      setDone(true);
      setTimeout(onClose, 900);
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <Modal title={`Reset password — ${user.username}`} onClose={onClose}>
      <form onSubmit={submit}>
        <Field label="New password" hint="12 characters or more, not a common password, not the username">
          <input className="input" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoFocus />
        </Field>
        {error && <div className="form-error">{error}</div>}
        {done && <div className="form-error" style={{ color: 'var(--ok-ink)' }}>Password reset.</div>}
        <div className="modal-foot" style={{ padding: '4px 0 14px', borderTop: 'none' }}>
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn primary" disabled={done}>Reset password</button>
        </div>
      </form>
    </Modal>
  );
}

// The backup: the Express server sends its database file; the Worker sends
// JSON in parts (D1 allows 50 queries per request), put together here into
// one file in the usual format.
async function downloadBackup() {
  const info = await api('/backup/info');
  if (info.kind !== 'json-parts') {
    window.location.href = '/api/backup';
    return;
  }
  let dump = null;
  for (let part = 0; part < info.parts; part++) {
    const piece = await api(`/backup?part=${part}`);
    if (!dump) dump = { format: piece.format, version: piece.version, exported_at: piece.exported_at, tables: {} };
    Object.assign(dump.tables, piece.tables);
  }
  saveJson(dump, `aragocor-backup-${dump.exported_at.slice(0, 10)}.json`);
}

// The nightly copies (server/src/backups.js, worker/src/backups.js). On the
// Worker a day comes in parts, put together here into one file.
function saveJson(dump, name) {
  const blob = new Blob([JSON.stringify(dump, null, 1)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

async function downloadStored(kind, b) {
  if (kind === 'file') {
    window.location.href = `/api/backup/stored/${b.day}/${encodeURIComponent(b.files[0].name)}`;
    return;
  }
  let dump = null;
  for (const f of b.files) {
    const piece = await api(`/backup/stored/${b.day}/${encodeURIComponent(f.name)}`);
    if (!dump) dump = { format: piece.format, version: piece.version, exported_at: piece.exported_at, tables: {} };
    Object.assign(dump.tables, piece.tables);
  }
  saveJson(dump, `aragocor-backup-${b.day}.json`);
}

const size = (n) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

// What was deleted (samples, orders, shipments, invoices, quotes and other
// documents — an admin's, whatever their status), newest first. Each has a
// full copy in the database and the backups, to put back by hand if needed.
const KIND_LABEL = { sample: 'Sample', order: 'Order', shipment: 'Shipment', invoice: 'Invoice', document: 'Document' };
function DeletedCopy({ id, onClose }) {
  const { data, error } = useLoad(() => api(`/deleted/${id}`), [id]);
  return (
    <Modal title={data ? `${data.label} — the copy kept` : 'The copy kept'} onClose={onClose} size="lg">
      {error && <div className="banner error">{error}</div>}
      {data && (
        <>
          <p className="form-note" style={{ marginTop: 0 }}>
            Deleted {fmtDate(data.deleted_at)}{data.deleted_by_name ? ` by ${personName(data.deleted_by_name)}` : ''}{data.reason ? ` — ${data.reason}` : ''}.
            Everything it had, and every record that let go of it, as it was then. Putting it back is a job for whoever looks after the system.
          </p>
          <pre className="deleted-copy">{JSON.stringify(data.snapshot, null, 2)}</pre>
        </>
      )}
    </Modal>
  );
}

function DeletedRecords() {
  const { data, error } = useLoad(() => api('/deleted'));
  const [showing, setShowing] = useState(null);
  if (error) return <div className="banner error">{error}</div>;
  if (!data) return null;
  return (
    <section className="card">
      <div className="card-title">
        <span className="card-title-main"><Icon name="archive" size={15} />Deleted records</span>
        <span className="hint">each with a full copy, to put back by hand if needed</span>
      </div>
      <div className="card-body">
        {data.length === 0 ? <EmptyState>Nothing has been deleted.</EmptyState> : (
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>What</th><th>Was</th><th>Deleted</th><th>By</th><th>Why</th><th /></tr></thead>
              <tbody>
                {data.map((d) => (
                  <tr key={d.id}>
                    <td><span className="strong">{d.label}</span><div className="cell-sub">{KIND_LABEL[d.kind] || d.kind}</div></td>
                    <td className="dim">{d.status ? d.status.replace('_', ' ') : '—'}</td>
                    <td className="dim nowrap">{fmtDate(d.deleted_at)}</td>
                    <td>{personName(d.deleted_by_name) || '—'}</td>
                    <td className="dim" style={{ maxWidth: 320 }}>{d.reason || '—'}</td>
                    <td className="row-actions"><button className="btn small ghost" onClick={() => setShowing(d.id)}>Show copy</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      {showing && <DeletedCopy id={showing} onClose={() => setShowing(null)} />}
    </section>
  );
}

function NightlyBackups() {
  const { data, error } = useLoad(() => api('/backup/stored'));
  const [busy, setBusy] = useState(null);
  const [problem, setProblem] = useState(null);
  if (error) return <div className="banner error">{error}</div>;
  if (!data) return null;
  // Judged by the newest night saved whole: a night missing a part could not be
  // restored (the parts are made an hour apart).
  const latest = data.backups.find((b) => b.complete) || null;
  const daysOld = latest ? Math.round((Date.parse(`${todayISO()}T00:00:00Z`) - Date.parse(`${latest.day}T00:00:00Z`)) / 864e5) : null;
  // Still missing a part after every part was due, and newer than the latest
  // whole night (tonight's, while its parts are being made, is neither).
  const broken = data.backups.find((b) => b.overdue && (!latest || b.day > latest.day)) || null;
  const download = async (b) => {
    setProblem(null);
    setBusy(b.day);
    try { await downloadStored(data.kind, b); } catch (err) { setProblem(err.message); }
    setBusy(null);
  };
  return (
    <section className="card nightly-backups">
      <div className="card-title">
        <span className="card-title-main"><Icon name="lock" size={15} />Nightly backups</span>
        <span className="hint">kept {data.keep.days} days, and the first whole night of each month for {data.keep.months} months</span>
      </div>
      <div className="card-body">
        <p className="guide-summary">
          A copy of everything is made every night by itself{data.kind === 'json-parts' ? ', into the Cloudflare storage beside the documents' : ', next to the database'} —
          the same as <strong>Download backup</strong> above. Keep one somewhere else too: the off-site copy does this every day once it is set up; until then, once a month, download the latest and put it in the company’s Google Drive.
        </p>
        {daysOld != null && daysOld > 2 && (
          <div className="banner warn">The latest whole nightly backup is from {fmtDate(latest.day)} — {daysOld} days ago. The nightly job may have stopped; download one now with <strong>Download backup</strong>.</div>
        )}
        {broken && (daysOld == null || daysOld <= 2) && (
          <div className="banner warn">The night of {fmtDate(broken.day)} is missing a part, so it could not be restored{latest ? `; the latest whole one is ${fmtDate(latest.day)}` : ''}. Download one now with <strong>Download backup</strong> if in doubt.</div>
        )}
        {problem && <div className="banner error">{problem}</div>}
        {!data.backups.length && <p className="dim">None yet — the first is made tonight.</p>}
        {data.backups.length > 0 && (
          <table className="table">
            <thead><tr><th>Night of</th><th className="num">Size</th><th /><th /></tr></thead>
            <tbody>
              {data.backups.slice(0, 12).map((b) => (
                <tr key={b.day}>
                  <td className="strong nowrap">{fmtDate(b.day)}</td>
                  <td className="num">{size(b.size)}</td>
                  <td>
                    {b.complete ? <Badge kind="ok">complete</Badge>
                      : b.overdue ? <Badge kind="warn" title="A part is missing: this night could not be restored">partial</Badge>
                        : <Badge kind="muted" title="Its parts are made an hour apart; the last is due by 12:15 UTC">in progress</Badge>}
                  </td>
                  <td className="row-actions">
                    <button className="btn small ghost" disabled={busy === b.day} onClick={() => download(b)}>{busy === b.day ? 'Preparing…' : 'Download'}</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </section>
  );
}

export default function Users() {
  const { user: me } = useAuth();
  const [backingUp, setBackingUp] = useState(false);
  const [backupError, setBackupError] = useState(null);
  const { data: people, reload: reloadPeople } = useLoad(() => api('/people'));
  const profileOf = (id) => (people || []).find((p) => p.id === id);
  const { data, error, reload } = useLoad(() => api('/users'));
  const [editing, setEditing] = useState(null);
  const [resetting, setResetting] = useState(null);

  return (
    <>
      <PageHeader
        title="Users & Access"
        sub="Accounts and roles — approval authority follows the expense policy matrix"
        actions={
          <>
            <button className="btn" title="Download a snapshot of the database" disabled={backingUp} onClick={async () => {
              setBackupError(null);
              setBackingUp(true);
              try { await downloadBackup(); } catch (err) { setBackupError(err.message); }
              setBackingUp(false);
            }}>{backingUp ? 'Preparing…' : 'Download backup'}</button>
            <button className="btn primary" onClick={() => setEditing({})}>New user</button>
          </>
        }
      />
      {(error || backupError) && <div className="banner error">{error || backupError}</div>}
      <div className="card table-wrap">
        <table className="table">
          <thead>
            <tr><th>Username</th><th>Full name</th><th>Email</th><th>Role</th><th>Status</th><th>Created</th><th /></tr>
          </thead>
          <tbody>
            {(data || []).map((u) => (
              <tr key={u.id}>
                <td className="strong">{u.username}{me?.id === u.id && <span className="dim"> (you)</span>}</td>
                <td>{u.full_name}</td>
                <td>{profileOf(u.id)?.email || <span className="dim">{u.active ? 'none — reminders stay in the app' : '—'}</span>}</td>
                <td><Badge kind={ROLE_KIND[u.role]}>{u.role}</Badge></td>
                <td>{u.active ? <Badge kind="ok">active</Badge> : <Badge kind="muted">deactivated</Badge>}</td>
                <td className="dim nowrap">{fmtDate(u.created_at)}</td>
                <td className="row-actions">
                  <button className="btn small ghost" onClick={() => setEditing(u)}>Edit</button>
                  {u.id !== me?.id && <button className="btn small ghost" onClick={() => setResetting(u)}>Reset password</button>}
                </td>
              </tr>
            ))}
            {data && data.length === 0 && <tr><td colSpan={7}><EmptyState>No users.</EmptyState></td></tr>}
          </tbody>
        </table>
      </div>
      <NightlyBackups />
      <DeletedRecords />
      {editing && <UserForm initial={editing} profile={editing.id ? profileOf(editing.id) : null} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); reload(); reloadPeople(); }} />}
      {resetting && <ResetPasswordModal user={resetting} onClose={() => setResetting(null)} />}
    </>
  );
}
