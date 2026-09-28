// The team hub on the page: the people (for @mentions and giving tasks), a
// text box that completes @names, text that shows mentions, the conversation
// on any record, and a record's tasks. Used by every detail view, the Tasks
// and Team pages and the company timeline.
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { useLoad, Badge } from './ui.jsx';
import { fmtDate, todayISO } from '../format.js';

/* ------------------------------------------------------------- the people */

let peopleCache = null;
let peoplePromise = null;
const peopleListeners = new Set();

function loadPeople(force = false) {
  if (!peoplePromise || force) {
    peoplePromise = api('/people').then((list) => {
      peopleCache = list;
      peopleListeners.forEach((fn) => fn(list));
      return list;
    }).catch(() => {
      peoplePromise = null;
      return peopleCache || [];
    });
  }
  return peoplePromise;
}

/** The active team, loaded once and shared by every picker on the page. */
export function usePeople() {
  const [list, setList] = useState(peopleCache || []);
  useEffect(() => {
    peopleListeners.add(setList);
    loadPeople().then(setList);
    return () => peopleListeners.delete(setList);
  }, []);
  return list;
}
export const refreshPeople = () => loadPeople(true);

const firstName = (p) => String(p.full_name || '').split(/\s+/)[0];

/** handle → person, the way the server reads mentions (hub.js mentionedIn). */
function handleMap(people) {
  const map = new Map(people.map((p) => [p.username.toLowerCase(), p]));
  const counts = new Map();
  for (const p of people) counts.set(firstName(p).toLowerCase(), (counts.get(firstName(p).toLowerCase()) || 0) + 1);
  for (const p of people) {
    const f = firstName(p).toLowerCase();
    if (f && counts.get(f) === 1 && !map.has(f)) map.set(f, p);
  }
  return map;
}

/* ------------------------------------------------------------ small parts */

/** "just now", "5 min ago", "3 h ago", "yesterday", or the date. */
export function timeAgo(when) {
  if (!when) return '';
  const t = Date.parse(String(when).includes('T') ? when : `${String(when).replace(' ', 'T')}Z`);
  if (Number.isNaN(t)) return fmtDate(when);
  const mins = Math.round((Date.now() - t) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  if (mins < 24 * 60) return `${Math.round(mins / 60)} h ago`;
  if (mins < 48 * 60) return 'yesterday';
  return fmtDate(when);
}

export function Avatar({ name, size = 28 }) {
  const initials = String(name || '?').split(/\s+/).filter((w) => /^[A-Za-z]/.test(w)).map((w) => w[0]).slice(0, 2).join('').toUpperCase();
  return <span className="avatar-sm" style={{ width: size, height: size, fontSize: size * 0.4 }} aria-hidden="true">{initials || '?'}</span>;
}

/** Where a record opens. */
export function recordLink(type, id, docType) {
  switch (type) {
    case 'customer': return `/customers?open=${id}`;
    case 'sample': return `/samples?open=${id}`;
    case 'document': return docType === 'quote' ? `/quotes?open=${id}` : `/documents?open=${id}`;
    case 'invoice': return `/invoices?open=${id}`;
    case 'expense': return `/expenses?open=${id}`;
    case 'campaign': return `/marketing/ads?campaign=${id}`;
    case 'task': return `/tasks?open=${id}`;
    default: return '/';
  }
}

/** Text with @mentions picked out, line breaks kept. */
export function MentionText({ text }) {
  const people = usePeople();
  const map = useMemo(() => handleMap(people), [people]);
  const parts = [];
  const re = /(^|[^\w@.])@([A-Za-z][\w.-]{0,31})/g;
  let last = 0;
  let m;
  const s = String(text || '');
  while ((m = re.exec(s))) {
    const handle = m[2].replace(/[.-]+$/, '');
    const p = map.get(handle.toLowerCase());
    if (!p) continue;
    const at = m.index + m[1].length;
    parts.push(s.slice(last, at));
    parts.push(<span key={at} className="mention" title={p.full_name}>@{firstName(p)}</span>);
    last = at + 1 + handle.length;
  }
  parts.push(s.slice(last));
  return <span className="rich-text">{parts}</span>;
}

/**
 * A text box that completes @names: type @ and a few letters, pick with the
 * arrows and Enter (or a click). Ctrl/⌘+Enter sends.
 */
export function MentionInput({ value, onChange, onSubmit, placeholder, rows = 2, autoFocus, single = false, className = '' }) {
  const people = usePeople();
  const ref = useRef(null);
  const [menu, setMenu] = useState(null); // { start, query, index }

  const matches = useMemo(() => {
    if (!menu) return [];
    const q = menu.query.toLowerCase();
    return people.filter((p) => p.username.toLowerCase().startsWith(q)
      || String(p.full_name).toLowerCase().split(/[\s()—-]+/).some((w) => w && w.startsWith(q))).slice(0, 6);
  }, [menu, people]);

  const look = (text, caret) => {
    const m = /(^|[^\w@.])@([\w.-]{0,30})$/.exec(text.slice(0, caret));
    setMenu(m ? { start: caret - m[2].length - 1, query: m[2], index: 0 } : null);
  };

  const pick = (p) => {
    const el = ref.current;
    const caret = el ? el.selectionStart : value.length;
    const next = `${value.slice(0, menu.start)}@${p.username} ${value.slice(caret)}`;
    onChange(next);
    setMenu(null);
    const pos = menu.start + p.username.length + 2;
    requestAnimationFrame(() => { if (el) { el.focus(); el.setSelectionRange(pos, pos); } });
  };

  const onKeyDown = (e) => {
    if (menu && matches.length) {
      if (e.key === 'ArrowDown') { e.preventDefault(); setMenu({ ...menu, index: (menu.index + 1) % matches.length }); return; }
      if (e.key === 'ArrowUp') { e.preventDefault(); setMenu({ ...menu, index: (menu.index - 1 + matches.length) % matches.length }); return; }
      if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); pick(matches[menu.index]); return; }
      if (e.key === 'Escape') { e.preventDefault(); setMenu(null); return; }
    }
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey || single) && onSubmit) { e.preventDefault(); onSubmit(); }
  };

  const Tag = single ? 'input' : 'textarea';
  return (
    <div className={`mention-box ${className}`}>
      <Tag
        ref={ref} className="input" rows={single ? undefined : rows} value={value} placeholder={placeholder} autoFocus={autoFocus}
        onChange={(e) => { onChange(e.target.value); look(e.target.value, e.target.selectionStart); }}
        onKeyDown={onKeyDown} onBlur={() => setTimeout(() => setMenu(null), 150)}
        onClick={(e) => look(e.target.value, e.target.selectionStart)}
      />
      {menu && matches.length > 0 && (
        <div className="mention-menu" role="listbox">
          {matches.map((p, i) => (
            <button type="button" key={p.id} role="option" aria-selected={i === menu.index}
              className={i === menu.index ? 'active' : ''} onMouseDown={(e) => { e.preventDefault(); pick(p); }}>
              <Avatar name={p.full_name} size={20} /> <span>{p.full_name}</span> <span className="dim">@{p.username}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------ the conversation */

/**
 * The conversation on a record. Anyone writes; @name brings someone in (they
 * are told, and mailed); whoever is already in it hears the replies.
 */
export function Discussion({ entityType, entityId, title = 'Discussion', placeholder = 'Write a note for the team — @name to bring someone in', compact = false }) {
  const { user, can } = useAuth();
  const { data, reload } = useLoad(() => api(`/comments?entity_type=${entityType}&entity_id=${entityId}`), [entityType, entityId]);
  const [text, setText] = useState('');
  const [editing, setEditing] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const post = async () => {
    if (!text.trim()) return;
    setBusy(true);
    setError(null);
    try {
      await api('/comments', { method: 'POST', body: { entity_type: entityType, entity_id: entityId, body: text } });
      setText('');
      reload();
    } catch (err) {
      setError(err.message);
    }
    setBusy(false);
  };
  const save = async () => {
    try {
      await api(`/comments/${editing.id}`, { method: 'PUT', body: { body: editing.text } });
      setEditing(null);
      reload();
    } catch (err) {
      setError(err.message);
    }
  };
  const remove = async (c) => {
    if (!window.confirm('Remove this?')) return;
    try {
      await api(`/comments/${c.id}`, { method: 'DELETE' });
      reload();
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <div className={`discussion${compact ? ' compact' : ''}`}>
      {title && <div className="section-label">{title}{data?.length ? <span className="count"> {data.length}</span> : null}</div>}
      {(data || []).length > 0 && (
        <ul className="thread">
          {data.map((c) => (
            <li key={c.id}>
              <Avatar name={c.author_name} />
              <div className="thread-body">
                <div className="thread-head">
                  <strong>{c.author_name}</strong>
                  <span className="dim">{timeAgo(c.created_at)}{c.edited_at ? ' · edited' : ''}</span>
                  <span className="thread-actions">
                    {c.author_id === user.id && editing?.id !== c.id && <button className="link-btn" onClick={() => setEditing({ id: c.id, text: c.body })}>edit</button>}
                    {(c.author_id === user.id || can('manager')) && <button className="link-btn" onClick={() => remove(c)}>remove</button>}
                  </span>
                </div>
                {editing?.id === c.id ? (
                  <div className="thread-edit">
                    <MentionInput value={editing.text} onChange={(v) => setEditing({ ...editing, text: v })} onSubmit={save} autoFocus />
                    <div className="field-row"><button className="btn small primary" onClick={save}>Save</button><button className="btn small ghost" onClick={() => setEditing(null)}>Cancel</button></div>
                  </div>
                ) : <div className="thread-text"><MentionText text={c.body} /></div>}
              </div>
            </li>
          ))}
        </ul>
      )}
      <div className="thread-compose">
        <MentionInput value={text} onChange={setText} onSubmit={post} placeholder={placeholder} />
        <div className="field-row">
          <button className="btn small primary" onClick={post} disabled={busy || !text.trim()}>{busy ? 'Posting…' : 'Post'}</button>
          <span className="dim small-note">Ctrl/⌘ + Enter posts</span>
        </div>
      </div>
      {error && <div className="form-error">{error}</div>}
    </div>
  );
}

/* ------------------------------------------------------------- the tasks */

export function DueBadge({ task }) {
  if (task.done_at) return <Badge kind="ok">done</Badge>;
  if (!task.due_on) return null;
  const today = todayISO();
  if (task.due_on < today) return <Badge kind="danger">late · {fmtDate(task.due_on)}</Badge>;
  if (task.due_on === today) return <Badge kind="warn">today</Badge>;
  return <Badge kind="muted">{fmtDate(task.due_on)}</Badge>;
}

/** One task line: tick it off, see who and when, open it. */
export function TaskLine({ task, onChanged, showRecord = true, onOpen }) {
  const [busy, setBusy] = useState(false);
  const toggle = async () => {
    setBusy(true);
    try {
      await api(`/tasks/${task.id}/${task.done_at ? 'reopen' : 'done'}`, { method: 'POST' });
      onChanged?.();
    } catch (err) {
      window.alert(err.message);
    }
    setBusy(false);
  };
  return (
    <li className={`task-line${task.done_at ? ' done' : ''}`}>
      <input type="checkbox" checked={!!task.done_at} onChange={toggle} disabled={busy} aria-label={task.done_at ? 'Reopen' : 'Mark done'} />
      <div className="task-main">
        <button type="button" className="task-title link-btn" onClick={() => onOpen?.(task)}>{task.title}</button>
        <div className="task-sub">
          {task.assignee_name && <span>{task.assignee_name}</span>}
          {showRecord && task.entity_label && <Link to={recordLink(task.entity_type, task.entity_id, task.entity_doc_type)}>{task.entity_label}</Link>}
          {task.comment_count > 0 && <span className="dim">{task.comment_count} note{task.comment_count === 1 ? '' : 's'}</span>}
          {task.done_at && task.done_by_name && <span className="dim">done by {task.done_by_name}</span>}
        </div>
      </div>
      <DueBadge task={task} />
    </li>
  );
}

/** A quick "add a task" row: what, for whom, by when. */
export function TaskAdder({ entityType, entityId, onAdded, compact = false }) {
  const { user } = useAuth();
  const people = usePeople();
  const [title, setTitle] = useState('');
  const [assignee, setAssignee] = useState('');
  const [due, setDue] = useState('');
  const [error, setError] = useState(null);
  const add = async (e) => {
    e?.preventDefault();
    if (!title.trim()) return;
    setError(null);
    try {
      await api('/tasks', { method: 'POST', body: { title, assignee_id: assignee || user.id, due_on: due || null, entity_type: entityType, entity_id: entityId } });
      setTitle('');
      setDue('');
      onAdded?.();
    } catch (err) {
      setError(err.message);
    }
  };
  return (
    <form className={`task-adder${compact ? ' compact' : ''}`} onSubmit={add}>
      <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Add a task…" />
      <select className="input" value={assignee} onChange={(e) => setAssignee(e.target.value)} aria-label="For">
        <option value="">for me</option>
        {people.filter((p) => p.id !== user.id).map((p) => <option key={p.id} value={p.id}>for {p.full_name}</option>)}
      </select>
      <input className="input" type="date" value={due} onChange={(e) => setDue(e.target.value)} aria-label="Due" />
      <button className="btn small" type="submit" disabled={!title.trim()}>Add</button>
      {error && <div className="form-error">{error}</div>}
    </form>
  );
}

/** A record's tasks: open ones first, and a way to add one. */
export function RecordTasks({ entityType, entityId }) {
  const navigate = useNavigate();
  const { data, reload } = useLoad(() => api(`/tasks?entity_type=${entityType}&entity_id=${entityId}`), [entityType, entityId]);
  const open = (data || []).filter((t) => !t.done_at);
  const done = (data || []).filter((t) => t.done_at);
  return (
    <div className="record-tasks">
      <div className="section-label">Tasks{open.length ? <span className="count"> {open.length} open</span> : null}</div>
      {(open.length > 0 || done.length > 0) && (
        <ul className="todo-list">
          {open.map((t) => <TaskLine key={t.id} task={t} onChanged={reload} showRecord={false} onOpen={() => navigate(`/tasks?open=${t.id}`)} />)}
          {done.slice(0, 3).map((t) => <TaskLine key={t.id} task={t} onChanged={reload} showRecord={false} onOpen={() => navigate(`/tasks?open=${t.id}`)} />)}
        </ul>
      )}
      <TaskAdder entityType={entityType} entityId={entityId} onAdded={reload} compact />
    </div>
  );
}

/** A record's tasks and conversation, as the foot of its detail view. */
export function Collaboration({ entityType, entityId, tasks = true }) {
  return (
    <div className="collaboration">
      {tasks && <RecordTasks entityType={entityType} entityId={entityId} />}
      <Discussion entityType={entityType} entityId={entityId} />
    </div>
  );
}
