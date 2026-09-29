// The team board — updates for everyone: news, wins, questions, what is
// happening this week. Everyone sees a post in their inbox (and the team's
// chat channel, if connected); replies reach whoever posted. Beside it, the
// team: who does what, and how to reach them.
import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { useLoad, PageHeader, EmptyState } from '../components/ui.jsx';
import { usePeople, MentionInput, MentionText, Discussion, Avatar, timeAgo } from '../components/hub.jsx';
import { personName } from '../format.js';

function Post({ post, open, onToggle, onRemoved, highlight }) {
  const { user, can } = useAuth();
  const ref = useRef(null);
  useEffect(() => {
    if (highlight && ref.current) ref.current.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, [highlight]);
  const remove = async () => {
    if (!window.confirm('Remove this post and its replies?')) return;
    await api(`/comments/${post.id}`, { method: 'DELETE' });
    onRemoved();
  };
  return (
    <li className={`post${highlight ? ' highlight' : ''}`} ref={ref}>
      <Avatar name={post.author_name} size={34} />
      <div className="post-body">
        <div className="thread-head">
          <strong>{personName(post.author_name)}</strong>
          <span className="dim">{timeAgo(post.created_at)}{post.edited_at ? ' · edited' : ''}</span>
          {(post.author_id === user.id || can('manager')) && <span className="thread-actions"><button className="link-btn" onClick={remove}>remove</button></span>}
        </div>
        <div className="post-text"><MentionText text={post.body} /></div>
        <button className="link-btn" onClick={onToggle}>
          {open ? 'Hide replies' : post.reply_count ? `${post.reply_count} repl${post.reply_count === 1 ? 'y' : 'ies'}${post.last_reply_at ? ` · last ${timeAgo(post.last_reply_at)}` : ''}` : 'Reply'}
        </button>
        {open && <Discussion entityType="post" entityId={post.id} title={null} placeholder="Reply — @name to bring someone in" compact />}
      </div>
    </li>
  );
}

export default function Team() {
  const [searchParams] = useSearchParams();
  const focus = Number(searchParams.get('post')) || null;
  const { data: posts, error, reload } = useLoad(() => api('/comments?entity_type=team&entity_id=0'));
  const people = usePeople();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const [open, setOpen] = useState(() => new Set(focus ? [focus] : []));

  useEffect(() => {
    if (focus) setOpen((s) => new Set([...s, focus]));
  }, [focus]);

  const post = async () => {
    if (!text.trim()) return;
    setBusy(true);
    setErr(null);
    try {
      await api('/comments', { method: 'POST', body: { entity_type: 'team', entity_id: 0, body: text } });
      setText('');
      reload();
    } catch (e) {
      setErr(e.message);
    }
    setBusy(false);
  };
  const toggle = (id) => setOpen((s) => {
    const next = new Set(s);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });

  return (
    <>
      <PageHeader title="Team board" sub="Updates for everyone — news, wins, questions, this week’s plan. Everyone sees a post; @name brings someone in." />
      {(error || err) && <div className="banner error">{error || err}</div>}
      <div className="dash-columns">
        <div className="dash-col">
          <section className="card card-body">
            <MentionInput value={text} onChange={setText} onSubmit={post} rows={3}
              placeholder="Share an update with the team — a win, a question, what is happening this week…" />
            <div className="field-row" style={{ marginTop: 8 }}>
              <button className="btn primary" onClick={post} disabled={busy || !text.trim()}>{busy ? 'Posting…' : 'Post to the team'}</button>
              <span className="dim small-note">Everyone sees it in their inbox · Ctrl/⌘ + Enter posts</span>
            </div>
          </section>
          <section className="card card-body">
            {posts && posts.length === 0 ? (
              <EmptyState>No posts yet. The first update of the week is a good start — what is everyone working on?</EmptyState>
            ) : (
              <ul className="post-list">
                {(posts || []).map((p) => (
                  <Post key={p.id} post={p} open={open.has(p.id)} onToggle={() => toggle(p.id)} onRemoved={reload} highlight={p.id === focus} />
                ))}
              </ul>
            )}
          </section>
        </div>
        <div className="dash-col">
          <section className="card">
            <div className="card-title"><span className="card-title-main">The team</span><span className="hint">{people.length}</span></div>
            <div className="card-body">
              <ul className="people-list">
                {people.map((p) => (
                  <li key={p.id}>
                    <Avatar name={p.full_name} size={30} />
                    <div>
                      <div className="strong">{personName(p.full_name)} <span className="dim">@{p.username}</span></div>
                      <div className="cell-sub">
                        {[p.title, p.email && <a key="e" href={`mailto:${p.email}`}>{p.email}</a>, p.phone && <a key="p" href={`tel:${p.phone.replace(/[^\d+]/g, '')}`}>{p.phone}</a>]
                          .filter(Boolean).reduce((acc, x, i) => (i ? [...acc, ' · ', x] : [x]), [])}
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          </section>
        </div>
      </div>
    </>
  );
}
