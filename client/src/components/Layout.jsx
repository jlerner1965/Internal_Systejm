import { useEffect, useRef, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../auth.jsx';
import { api } from '../api.js';
import { Icon, Modal, Field } from './ui.jsx';
import GlobalSearch from './Search.jsx';
import { personName, initialsOf } from '../format.js';

// The pages people work in. The system is the sales and marketing hub:
// leads, samples, quotes, documents and the marketing feeds. Help.jsx groups
// its guides the same way (`section` in help.js).
//
// Switched off, not removed: the operations pages (Stock & Movements,
// Production, Shipments, Equipment, Sites, Warehouses), Plan & payment
// schedule and Sales Orders still answer at their old addresses (App.jsx)
// with their data intact, but are off the menu, the dashboard and the guide.
// So are Tasks and the Team board, and the Discussion and Tasks at the foot
// of each record (James, 8 Oct 2026: nobody will use them): to bring them
// back, add the lines here and put <Collaboration> back on the records.
// To bring one back, add its line here and its guide section in help.js.
const NAV = [
  {
    section: null,
    items: [
      { to: '/', label: 'Dashboard', icon: 'dashboard', end: true },
      // What is yours to see: reminders, and anything addressed to you.
      { to: '/inbox', label: 'Inbox', icon: 'inbox', badge: 'unread' },
    ],
  },
  {
    section: 'Sales & marketing',
    items: [
      { to: '/customers', label: 'Leads & customers', icon: 'users' },
      { to: '/samples', label: 'Samples', icon: 'beaker' },
      { to: '/quotes', label: 'Quotes', icon: 'invoice' },
      { to: '/documents', label: 'Documents', icon: 'folder' },
      { to: '/invoices', label: 'Invoices', icon: 'receipt' },
      // Website analytics and Google Ads, a tab each.
      { to: '/marketing', label: 'Marketing', icon: 'megaphone' },
    ],
  },
  {
    section: 'Spend',
    items: [{ to: '/expenses', label: 'Expenses & Budgets', icon: 'dollar' }],
  },
];

// Looked things up in now and then rather than worked in, so they sit at the
// foot of the menu, out of the way of the daily pages.
const LOOKUP = [
  { to: '/assets', label: 'Assets', icon: 'archive' },
  { to: '/help', label: 'Help & guides', icon: 'help' },
];

// Set up once and rarely changed, so they wait behind Settings. The brand is
// here for everyone to see, though only executives may change it (spec §7).
const SETTINGS = [
  { to: '/setup', label: 'Launch checklist', icon: 'listChecks' },
  { to: '/minerals', label: 'Products & prices', icon: 'box' },
  { to: '/notify', label: 'Notifications', icon: 'bell' },
  { to: '/brand', label: 'Brand', icon: 'palette' },
  { to: '/users', label: 'Users & Access', icon: 'shield', minRole: 'admin' },
];

const navLink = (item, counts = {}) => (
  <NavLink key={item.to} to={item.to} end={item.end}>
    <Icon name={item.icon} />
    {item.label}
    {item.badge && counts[item.badge] > 0 && (
      <span className={`nav-badge${item.badge === 'tasks_due' ? ' due' : ''}`} aria-label={`${counts[item.badge]} ${item.badge === 'unread' ? 'unread' : 'due'}`}>
        {counts[item.badge] > 99 ? '99+' : counts[item.badge]}
      </span>
    )}
  </NavLink>
);

// The menu's badge: unread in the inbox (the count of tasks due comes too,
// for when Tasks is back on the menu).
// Polled once a minute, on every page change, and when a page says so.
function useCounts(pathname) {
  const [counts, setCounts] = useState({});
  useEffect(() => {
    let alive = true;
    const load = () => api('/inbox/count').then((c) => alive && setCounts(c)).catch(() => {});
    load();
    const t = setInterval(load, 60000);
    window.addEventListener('inbox-changed', load);
    return () => { alive = false; clearInterval(t); window.removeEventListener('inbox-changed', load); };
  }, [pathname]);
  return counts;
}

import brandLogo from '../assets/aragocor-logo.png';

// fresh: signed in by an email link a moment ago, so the old password (the
// one forgotten) is not asked for.
function ChangePasswordModal({ onClose, username, fresh: freshAtOpen = false }) {
  // The no-old-password window lasts 15 minutes from the link: past it, the
  // server asks for the current one, and so does this window.
  const [fresh, setFresh] = useState(freshAtOpen);
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [error, setError] = useState(null);
  const [done, setDone] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    setError(null);
    try {
      await api('/auth/change-password', { method: 'POST', body: fresh ? { new_password: next } : { current_password: current, new_password: next } });
      setDone(true);
      setTimeout(onClose, 900);
    } catch (err) {
      if (fresh && err.status === 400 && /Current and new password/.test(err.message)) {
        setFresh(false);
        setError('Your link sign-in was over 15 minutes ago, so your current password is needed. Forgotten it? Sign out and ask for a new link.');
      } else setError(err.message);
    }
  };

  return (
    <Modal title={fresh ? 'Choose a new password' : 'Change password'} onClose={onClose}>
      <form onSubmit={submit}>
        {fresh ? (
          <p className="dim">You signed in as <strong>{username}</strong> with an email link, so your old password is not needed.</p>
        ) : (
          <Field label="Current password">
            <input className="input" type="password" value={current} onChange={(e) => setCurrent(e.target.value)} autoFocus />
          </Field>
        )}
        <Field label="New password" hint="12 characters or more, not a common password, not the username">
          <input className="input" type="password" value={next} onChange={(e) => setNext(e.target.value)} autoFocus={fresh} autoComplete="new-password" />
        </Field>
        {error && <div className="form-error">{error}</div>}
        {done && <div className="form-error" style={{ color: 'var(--ok-ink)' }}>Password updated.</div>}
        <div className="modal-foot" style={{ padding: '4px 0 14px', borderTop: 'none' }}>
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn primary" disabled={done}>Update password</button>
        </div>
      </form>
    </Modal>
  );
}

export default function Layout() {
  const { user, logout, can } = useAuth();
  const [open, setOpen] = useState(false);
  const [changingPw, setChangingPw] = useState(false);
  const menuBtn = useRef(null);
  const closeBtn = useRef(null);

  const location = useLocation();
  const { pathname } = location;
  const navigate = useNavigate();
  // Just signed in by an email link (pages/SignInLink.jsx): choose a new password.
  useEffect(() => {
    if (location.state?.newPassword) {
      if (user?.new_password_without_current) setChangingPw(true);
      navigate(pathname, { replace: true, state: null });
    }
  }, [location.state, user, pathname, navigate]);

  // Settings starts closed. Landing on one of its pages opens it, so the page
  // shows as the current one; opening it brings its pages into view, even at
  // the foot of a short screen.
  const counts = useCounts(pathname);
  const inSettings = SETTINGS.some((item) => pathname === item.to || pathname.startsWith(`${item.to}/`));
  const [settingsOpen, setSettingsOpen] = useState(inSettings);
  const settingsList = useRef(null);
  useEffect(() => {
    if (inSettings) setSettingsOpen(true);
  }, [inSettings]);
  useEffect(() => {
    if (settingsOpen) settingsList.current?.scrollIntoView({ block: 'nearest' });
  }, [settingsOpen]);

  // On a phone the sidebar is a drawer. Opening it moves focus into it;
  // Escape or a tap outside closes it and hands focus back to the menu button.
  const closeMenu = () => {
    setOpen(false);
    menuBtn.current?.focus();
  };
  useEffect(() => {
    if (!open) return undefined;
    closeBtn.current?.focus();
    const onKey = (e) => e.key === 'Escape' && closeMenu();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  const initials = initialsOf(user?.full_name);

  return (
    <div className="shell">
      <a className="skip-link" href="#main">Skip to content</a>
      {/* Phones only: the bar that holds the menu, so nothing floats over the page. */}
      <header className="topbar">
        <button ref={menuBtn} className="topbar-menu" onClick={() => setOpen(true)} aria-label="Open the menu" aria-expanded={open}>
          <Icon name="menu" size={22} />
        </button>
        <img className="topbar-logo" src={brandLogo} alt="AragoCor Minerals" />
      </header>
      <aside className={`sidebar ${open ? 'open' : ''}`}>
        <div className="brand">
          <img className="brand-logo" src={brandLogo} alt="AragoCor Minerals" />
          <div className="brand-sub">Internal System</div>
          <button ref={closeBtn} className="icon-btn sidebar-close" onClick={closeMenu} aria-label="Close the menu">
            <Icon name="x" size={18} />
          </button>
        </div>
        {/* On a phone, choosing a page closes the drawer; opening Settings does not. */}
        <nav className="nav" onClick={(e) => e.target.closest('a') && setOpen(false)}>
          {NAV.map((group, gi) => (
            <div key={gi}>
              {group.section && <div className="nav-section">{group.section}</div>}
              {group.items.map((item) => navLink(item, counts))}
            </div>
          ))}
          <div className="nav-foot">
            {LOOKUP.map(navLink)}
            <button
              type="button"
              className={`nav-toggle${inSettings && !settingsOpen ? ' active' : ''}`}
              aria-expanded={settingsOpen}
              aria-controls="nav-settings"
              onClick={() => setSettingsOpen((o) => !o)}
            >
              <Icon name="sliders" />
              Settings
              <Icon name="chevronDown" size={14} />
            </button>
            <div id="nav-settings" className="nav-sub" ref={settingsList} hidden={!settingsOpen}>
              {SETTINGS.filter((item) => !item.minRole || can(item.minRole)).map(navLink)}
            </div>
          </div>
        </nav>
        <div className="sidebar-user">
          <NavLink to="/profile" className="sidebar-me" title="Your profile — email, phone, what reaches you" onClick={() => setOpen(false)}>
            <div className="avatar">{initials}</div>
            <div className="who">
              <div className="name">{personName(user?.full_name)}</div>
              <div className="role">{user?.role} · profile</div>
            </div>
          </NavLink>
          <button className="icon-btn" title="Change password" onClick={() => setChangingPw(true)}>
            <Icon name="key" size={15} />
          </button>
          <button className="icon-btn" title="Sign out" onClick={logout}>
            <Icon name="logout" size={15} />
          </button>
        </div>
      </aside>
      {open && <div className="scrim" onClick={closeMenu} aria-hidden="true" />}
      <main className="main" id="main" tabIndex={-1}>
        <div className="main-inner">
          <div className="main-top"><GlobalSearch /></div>
          <Outlet />
        </div>
      </main>
      {changingPw && <ChangePasswordModal username={user?.username} fresh={!!user?.new_password_without_current} onClose={() => setChangingPw(false)} />}
    </div>
  );
}
