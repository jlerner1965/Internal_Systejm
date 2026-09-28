import { useEffect, useRef, useState } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '../auth.jsx';
import { api } from '../api.js';
import { Icon, Modal, Field } from './ui.jsx';

// The pages people work in, grouped by the part of the business they serve.
// Help.jsx groups its guides the same way (`section` in help.js).
const NAV = [
  {
    section: null,
    items: [{ to: '/', label: 'Dashboard', icon: 'dashboard', end: true }],
  },
  {
    section: 'Sales & marketing',
    items: [
      { to: '/customers', label: 'Customers', icon: 'users' },
      { to: '/samples', label: 'Samples', icon: 'beaker' },
      { to: '/orders', label: 'Sales Orders', icon: 'cart' },
      { to: '/invoices', label: 'Invoices', icon: 'invoice' },
      { to: '/documents', label: 'Documents', icon: 'folder' },
      // Website analytics and Google Ads, a tab each, copied in monthly. The ad
      // money itself is approved in Expenses, like any other spend.
      { to: '/marketing', label: 'Marketing', icon: 'megaphone' },
    ],
  },
  {
    section: 'Finance',
    items: [
      { to: '/expenses', label: 'Expenses & Budgets', icon: 'dollar' },
      { to: '/plan', label: 'Plan & payment schedule', icon: 'compass' },
    ],
  },
  {
    section: 'Operations',
    items: [
      { to: '/stock', label: 'Stock & Movements', icon: 'layers' },
      { to: '/production', label: 'Production', icon: 'activity' },
      { to: '/shipments', label: 'Shipments', icon: 'truck' },
      { to: '/equipment', label: 'Equipment', icon: 'wrench' },
    ],
  },
];

// Looked things up in now and then rather than worked in, so they sit at the
// foot of the menu, out of the way of the daily pages.
const LOOKUP = [
  { to: '/locker', label: 'Domains & links', icon: 'globe' },
  { to: '/help', label: 'Help & guides', icon: 'help' },
];

// Set up once and rarely changed, so they wait behind Settings. The brand is
// here for everyone to see, though only executives may change it (spec §7).
const SETTINGS = [
  { to: '/minerals', label: 'Products & prices', icon: 'box' },
  { to: '/warehouses', label: 'Warehouses', icon: 'warehouse' },
  { to: '/sites', label: 'Sites', icon: 'mountain' },
  { to: '/brand', label: 'Brand', icon: 'palette' },
  { to: '/users', label: 'Users & Access', icon: 'shield', minRole: 'admin' },
];

const navLink = (item) => (
  <NavLink key={item.to} to={item.to} end={item.end}>
    <Icon name={item.icon} />
    {item.label}
  </NavLink>
);

import brandLogo from '../assets/aragocor-logo.png';

function ChangePasswordModal({ onClose }) {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [error, setError] = useState(null);
  const [done, setDone] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    setError(null);
    try {
      await api('/auth/change-password', { method: 'POST', body: { current_password: current, new_password: next } });
      setDone(true);
      setTimeout(onClose, 900);
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <Modal title="Change password" onClose={onClose}>
      <form onSubmit={submit}>
        <Field label="Current password">
          <input className="input" type="password" value={current} onChange={(e) => setCurrent(e.target.value)} autoFocus />
        </Field>
        <Field label="New password" hint="At least 8 characters">
          <input className="input" type="password" value={next} onChange={(e) => setNext(e.target.value)} />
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

  // Settings starts closed. Landing on one of its pages opens it, so the page
  // shows as the current one; opening it brings its pages into view, even at
  // the foot of a short screen.
  const { pathname } = useLocation();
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

  const initials = (user?.full_name || '?')
    .split(/\s+/)
    .map((p) => p[0])
    .slice(0, 2)
    .join('')
    .toUpperCase();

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
              {group.items.map(navLink)}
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
          <div className="avatar">{initials}</div>
          <div className="who">
            <div className="name">{user?.full_name}</div>
            <div className="role">{user?.role}</div>
          </div>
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
          <Outlet />
        </div>
      </main>
      {changingPw && <ChangePasswordModal onClose={() => setChangingPw(false)} />}
    </div>
  );
}
