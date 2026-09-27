import { useState } from 'react';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { useLoad, PageHeader, Modal, Field, SelectInput, Badge, EmptyState } from '../components/ui.jsx';
import { fmtDate } from '../format.js';

const ROLE_OPTIONS = [
  { value: 'admin', label: 'Admin — full access, user management, expense overrides' },
  { value: 'manager', label: 'Manager — edit data, approve orders/invoices/expenses' },
  { value: 'staff', label: 'Staff — day-to-day data entry' },
];
const ROLE_KIND = { admin: 'accent', manager: 'info', staff: 'muted' };

function UserForm({ initial, onClose, onSaved }) {
  const isNew = !initial.id;
  const [form, setForm] = useState({
    username: initial.username || '', full_name: initial.full_name || '',
    role: initial.role || 'staff', active: initial.active ?? 1, password: '',
  });
  const [error, setError] = useState(null);
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));

  const submit = async (e) => {
    e.preventDefault();
    setError(null);
    try {
      if (isNew) {
        await api('/users', {
          method: 'POST',
          body: { username: form.username, full_name: form.full_name, role: form.role, password: form.password },
        });
      } else {
        await api(`/users/${initial.id}`, {
          method: 'PUT',
          body: { full_name: form.full_name, role: form.role, active: !!form.active },
        });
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
        <Field label="Role"><SelectInput value={form.role} onChange={(v) => set('role', v)} options={ROLE_OPTIONS} /></Field>
        {isNew ? (
          <Field label="Password" hint="At least 8 characters">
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
        <Field label="New password" hint="At least 8 characters">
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

export default function Users() {
  const { user: me } = useAuth();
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
            <a className="btn" href="/api/backup" title="Download a snapshot of the database">Download backup</a>
            <button className="btn primary" onClick={() => setEditing({})}>New user</button>
          </>
        }
      />
      {error && <div className="banner error">{error}</div>}
      <div className="card table-wrap">
        <table className="table">
          <thead>
            <tr><th>Username</th><th>Full name</th><th>Role</th><th>Status</th><th>Created</th><th /></tr>
          </thead>
          <tbody>
            {(data || []).map((u) => (
              <tr key={u.id}>
                <td className="strong">{u.username}{me?.id === u.id && <span className="dim"> (you)</span>}</td>
                <td>{u.full_name}</td>
                <td><Badge kind={ROLE_KIND[u.role]}>{u.role}</Badge></td>
                <td>{u.active ? <Badge kind="ok">active</Badge> : <Badge kind="muted">deactivated</Badge>}</td>
                <td className="dim nowrap">{fmtDate(u.created_at)}</td>
                <td className="row-actions">
                  <button className="btn small ghost" onClick={() => setEditing(u)}>Edit</button>
                  <button className="btn small ghost" onClick={() => setResetting(u)}>Reset password</button>
                </td>
              </tr>
            ))}
            {data && data.length === 0 && <tr><td colSpan={6}><EmptyState>No users.</EmptyState></td></tr>}
          </tbody>
        </table>
      </div>
      {editing && <UserForm initial={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); reload(); }} />}
      {resetting && <ResetPasswordModal user={resetting} onClose={() => setResetting(null)} />}
    </>
  );
}
