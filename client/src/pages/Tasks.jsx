// Tasks — something to do, by a date, about something: given to a teammate
// or kept for yourself. Yours first; what you asked others for; everything
// open; what was done lately. A task opens with its notes and conversation.
import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { useLoad, PageHeader, Modal, Field, EmptyState, SearchBox, useUrlSearch } from '../components/ui.jsx';
import { usePeople, TaskLine, DueBadge, Discussion, recordLink, timeAgo } from '../components/hub.jsx';
import { fmtDate, personName } from '../format.js';

const TABS = [
  { key: 'mine', label: 'Mine' },
  { key: 'asked', label: 'Asked of others' },
  { key: 'open', label: 'All open' },
  { key: 'done', label: 'Done lately' },
];

function TaskForm({ initial, onClose, onSaved }) {
  const { user } = useAuth();
  const people = usePeople();
  const { data: companies } = useLoad(() => api('/customers'));
  const isNew = !initial.id;
  const [form, setForm] = useState({
    title: initial.title || '', notes: initial.notes || '', assignee_id: initial.assignee_id || user.id,
    due_on: initial.due_on || '', entity_type: initial.entity_type || '', entity_id: initial.entity_id || '',
  });
  const [error, setError] = useState(null);
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));
  // A task on the Tasks page can be about a company; one made on a record keeps its record.
  const aboutCompany = !form.entity_type || form.entity_type === 'customer';

  const submit = async (e) => {
    e.preventDefault();
    setError(null);
    try {
      const body = { ...form, entity_type: form.entity_id ? form.entity_type || 'customer' : null, entity_id: form.entity_id || null };
      const saved = await api(isNew ? '/tasks' : `/tasks/${initial.id}`, { method: isNew ? 'POST' : 'PUT', body });
      onSaved(saved);
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <Modal title={isNew ? 'New task' : 'Edit task'} onClose={onClose}>
      <form onSubmit={submit}>
        <Field label="What needs doing">
          <input className="input" value={form.title} onChange={(e) => set('title', e.target.value)} autoFocus placeholder="Send Western the pallet pricing" />
        </Field>
        <div className="form-grid">
          <Field label="For">
            <select className="input" value={form.assignee_id} onChange={(e) => set('assignee_id', Number(e.target.value))}>
              {people.map((p) => <option key={p.id} value={p.id}>{p.id === user.id ? `me (${personName(p.full_name)})` : personName(p.full_name)}</option>)}
            </select>
          </Field>
          <Field label="Due" hint="Optional — it shows in their Needs you and morning email">
            <input className="input" type="date" value={form.due_on} onChange={(e) => set('due_on', e.target.value)} />
          </Field>
        </div>
        {aboutCompany ? (
          <Field label="About a company" hint="Optional">
            <select className="input" value={form.entity_id} onChange={(e) => { set('entity_type', e.target.value ? 'customer' : ''); set('entity_id', e.target.value ? Number(e.target.value) : ''); }}>
              <option value="">— none —</option>
              {(companies || []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </Field>
        ) : (
          <p className="form-note">About {initial.entity_label}</p>
        )}
        <Field label="Notes" hint="Optional">
          <textarea className="input" value={form.notes} onChange={(e) => set('notes', e.target.value)} />
        </Field>
        {error && <div className="form-error">{error}</div>}
        <div className="modal-foot" style={{ padding: '4px 0 14px', borderTop: 'none' }}>
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn primary" disabled={!form.title.trim()}>{isNew ? 'Add task' : 'Save'}</button>
        </div>
      </form>
    </Modal>
  );
}

function TaskDetail({ id, onClose, onChanged }) {
  const { user, can } = useAuth();
  const { data: t, error, reload } = useLoad(() => api(`/tasks/${id}`), [id]);
  const [editing, setEditing] = useState(false);
  const [err, setErr] = useState(null);
  const changed = () => { reload(); onChanged(); };
  const act = async (path, method = 'POST') => {
    setErr(null);
    try {
      await api(`/tasks/${id}${path}`, { method });
      if (method === 'DELETE') { onChanged(); onClose(); } else changed();
    } catch (e) {
      setErr(e.message);
    }
  };
  if (error) return <Modal title="Task" onClose={onClose}><div className="banner error">{error}</div></Modal>;
  if (!t) return <Modal title="Task" onClose={onClose}><p className="dim">Loading…</p></Modal>;
  const mayChange = t.created_by === user.id || t.assignee_id === user.id || can('manager');
  return (
    <Modal title={t.title} onClose={onClose} size="lg">
      <div className="company-head">
        <DueBadge task={t} />
        <span className="dim">for {personName(t.assignee_name) || '—'}</span>
        <span className="dim">· asked by {personName(t.created_by_name)} {timeAgo(t.created_at)}</span>
        {t.entity_label && <>· <Link to={recordLink(t.entity_type, t.entity_id, t.entity_doc_type)} onClick={onClose}>{t.entity_label}</Link></>}
      </div>
      {t.notes && <p className="rich-text">{t.notes}</p>}
      {t.done_at && <p className="dim">Done {fmtDate(t.done_at)}{t.done_by_name ? ` by ${personName(t.done_by_name)}` : ''}.</p>}
      {err && <div className="form-error">{err}</div>}
      {mayChange && (
        <div className="field-row" style={{ margin: '8px 0 4px' }}>
          {t.done_at ? <button className="btn" onClick={() => act('/reopen')}>Reopen</button> : <button className="btn primary" onClick={() => act('/done')}>Mark done</button>}
          <button className="btn" onClick={() => setEditing(true)}>Edit…</button>
          {(t.created_by === user.id || can('manager')) && <button className="btn ghost" onClick={() => { if (window.confirm('Delete this task?')) act('', 'DELETE'); }}>Delete</button>}
        </div>
      )}
      <Discussion entityType="task" entityId={t.id} />
      {editing && <TaskForm initial={t} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); changed(); }} />}
    </Modal>
  );
}

export default function Tasks() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [tab, setTab] = useState(searchParams.get('scope') || 'mine');
  const [q, setQ] = useUrlSearch(searchParams);
  const { data, error, reload } = useLoad(() => api(`/tasks?scope=${tab}`), [tab]);
  const [adding, setAdding] = useState(false);
  const [openId, setOpenId] = useState(() => (searchParams.get('open') ? Number(searchParams.get('open')) : null));

  useEffect(() => {
    const id = searchParams.get('open');
    if (id) setOpenId(Number(id));
  }, [searchParams]);
  const close = () => {
    setOpenId(null);
    if (searchParams.has('open')) {
      const next = new URLSearchParams(searchParams);
      next.delete('open');
      setSearchParams(next, { replace: true });
    }
  };
  const changed = () => { reload(); window.dispatchEvent(new Event('inbox-changed')); };

  const needle = q.trim().toLowerCase();
  const rows = (data || []).filter((t) => !needle || [t.title, t.notes, t.entity_label, t.assignee_name].some((v) => v && String(v).toLowerCase().includes(needle)));
  const late = rows.filter((t) => !t.done_at && t.due_on && t.due_on < new Date().toISOString().slice(0, 10)).length;

  return (
    <>
      <PageHeader
        title="Tasks"
        sub={tab === 'mine' ? `${rows.length} open${late ? ` · ${late} late` : ''} — give one to a teammate, or keep one for yourself` : 'Anything with a name and a date — on a company, a sample, a quote, a campaign'}
        actions={
          <>
            <SearchBox value={q} onChange={setQ} placeholder="Search tasks…" />
            <button className="btn primary" onClick={() => setAdding(true)}>New task</button>
          </>
        }
      />
      {error && <div className="banner error">{error}</div>}
      <div className="tabs">
        {TABS.map((t) => <button key={t.key} className={tab === t.key ? 'active' : ''} onClick={() => setTab(t.key)}>{t.label}</button>)}
      </div>
      <div className="card card-body">
        {data && rows.length === 0 ? (
          <EmptyState>{tab === 'mine' ? 'Nothing on your list. New task adds one — for you or for a teammate.' : 'Nothing here.'}</EmptyState>
        ) : (
          <ul className="todo-list">
            {rows.map((t) => <TaskLine key={t.id} task={t} onChanged={changed} onOpen={() => setOpenId(t.id)} />)}
          </ul>
        )}
      </div>
      {adding && <TaskForm initial={{}} onClose={() => setAdding(false)} onSaved={() => { setAdding(false); changed(); }} />}
      {openId && <TaskDetail id={openId} onClose={close} onChanged={changed} />}
    </>
  );
}
