// Inbox — everything that is yours to see: an @mention, a task given to you
// or finished for you, a reply in a conversation you are part of, a team
// post, activity on a lead you own. Opening one marks it read.
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api.js';
import { useLoad, PageHeader, EmptyState, Icon } from '../components/ui.jsx';
import { timeAgo, MentionText } from '../components/hub.jsx';
import { titleWithoutRole } from '../format.js';

const KIND = {
  mention: { icon: 'at', label: 'Mention' },
  task: { icon: 'checkSquare', label: 'Task' },
  reply: { icon: 'message', label: 'Reply' },
  post: { icon: 'megaphone', label: 'Team board' },
  lead: { icon: 'users', label: 'Your lead' },
  event: { icon: 'bell', label: 'Event' },
};
const TABS = [
  { key: 'all', label: 'Everything' }, { key: 'unread', label: 'Unread' },
  { key: 'mention', label: 'Mentions' }, { key: 'task', label: 'Tasks' },
];

export default function Inbox() {
  const navigate = useNavigate();
  const { data, error, reload } = useLoad(() => api('/inbox'));
  const [tab, setTab] = useState('all');
  const items = (data || []).filter((i) => tab === 'all' || (tab === 'unread' ? !i.read_at : i.kind === tab));
  const unread = (data || []).filter((i) => !i.read_at).length;
  const bump = () => window.dispatchEvent(new Event('inbox-changed'));

  const open = async (item) => {
    if (!item.read_at) {
      await api(`/inbox/${item.id}/read`, { method: 'POST' });
      bump();
    }
    if (item.link) navigate(item.link);
    else reload();
  };
  const readAll = async () => {
    await api('/inbox/read-all', { method: 'POST' });
    bump();
    reload();
  };
  const toggle = async (item, e) => {
    e.stopPropagation();
    await api(`/inbox/${item.id}/${item.read_at ? 'unread' : 'read'}`, { method: 'POST' });
    bump();
    reload();
  };

  return (
    <>
      <PageHeader
        title="Inbox"
        sub={`${unread} unread · mentions, tasks and replies — everything that is yours to see`}
        actions={unread > 0 && <button className="btn" onClick={readAll}>Mark all read</button>}
      />
      {error && <div className="banner error">{error}</div>}
      <div className="tabs">
        {TABS.map((t) => (
          <button key={t.key} className={tab === t.key ? 'active' : ''} onClick={() => setTab(t.key)}>
            {t.label}{t.key === 'unread' && unread ? <span className="count">{unread}</span> : null}
          </button>
        ))}
      </div>
      <div className="card">
        {data && items.length === 0 ? (
          <EmptyState>{tab === 'all' ? 'Nothing yet. When someone @mentions you, gives you a task or replies where you are part of the conversation, it lands here.' : 'Nothing here.'}</EmptyState>
        ) : (
          <ul className="inbox-list">
            {items.map((i) => (
              <li key={i.id} className={i.read_at ? '' : 'unread'} onClick={() => open(i)} role="button" tabIndex={0}
                onKeyDown={(e) => { if (e.key === 'Enter') open(i); }}>
                <span className={`inbox-icon ${i.kind}`}><Icon name={(KIND[i.kind] || KIND.event).icon} size={15} /></span>
                <div className="inbox-main">
                  <div className="inbox-title">{titleWithoutRole(i.title)}</div>
                  {i.body && <div className="inbox-body"><MentionText text={i.body} /></div>}
                  <div className="inbox-meta">{(KIND[i.kind] || KIND.event).label} · {timeAgo(i.created_at)}</div>
                </div>
                <button className="link-btn inbox-toggle" onClick={(e) => toggle(i, e)} title={i.read_at ? 'Mark unread' : 'Mark read'}>
                  {i.read_at ? 'unread' : 'read'}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </>
  );
}
