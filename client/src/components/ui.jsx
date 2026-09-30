import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, NavLink, useLocation } from 'react-router-dom';
import { guideFor } from '../help.js';

// ---- tiny icon set (16px stroke icons) --------------------------------------
const ICON_PATHS = {
  dashboard: 'M3 3h7v9H3zM14 3h7v5h-7zM14 12h7v9h-7zM3 16h7v5H3z',
  layers: 'M12 2 2 7l10 5 10-5-10-5zM2 12l10 5 10-5M2 17l10 5 10-5',
  box: 'M21 8v8l-9 5-9-5V8l9-5 9 5zM3.3 8.3 12 13l8.7-4.7M12 13v9',
  warehouse: 'M3 21V9l9-6 9 6v12M7 21v-8h10v8M10 17h4',
  users: 'M17 21v-2a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4v2M9.5 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM21 21v-2a4 4 0 0 0-3-3.87M15.5 3.13a4 4 0 0 1 0 7.75',
  cart: 'M6 6h15l-1.5 9h-12zM6 6 5 3H2M8.5 20a1 1 0 1 0 0-2 1 1 0 0 0 0 2zM17.5 20a1 1 0 1 0 0-2 1 1 0 0 0 0 2z',
  invoice: 'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8l-6-6zM14 2v6h6M8 13h8M8 17h5',
  mountain: 'M8 3 4 15l-2 6h20L15 6l-3 6-2.5-5L8 3z',
  activity: 'M22 12h-4l-3 8-6-16-3 8H2',
  truck: 'M1 3h15v13H1zM16 8h4l3 3v5h-7V8zM5.5 21a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM18.5 21a2 2 0 1 0 0-4 2 2 0 0 0 0 4z',
  wrench: 'M14.7 6.3a4.5 4.5 0 0 0-6.4 5.2L3 16.8V21h4.2l5.3-5.3a4.5 4.5 0 0 0 5.2-6.4L14 13l-3-3 3.7-3.7z',
  shield: 'M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10zM9 12l2 2 4-4',
  logout: 'M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9',
  key: 'M21 2l-2 2m-7.6 7.6a5.5 5.5 0 1 1-7.8 7.8 5.5 5.5 0 0 1 7.8-7.8zm0 0L15 8m0 0 3 3 4-4-3-3-4 4z',
  x: 'M18 6 6 18M6 6l12 12',
  search: 'M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM21 21l-4.35-4.35',
  menu: 'M3 6h18M3 12h18M3 18h18',
  plus: 'M12 5v14M5 12h14',
  dollar: 'M12 1v22M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6',
  compass: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM16.24 7.76 14.12 14.12 7.76 16.24 9.88 9.88l6.36-2.12z',
  beaker: 'M9 2h6M10 2v6.6L4 19a2 2 0 0 0 1.8 3h12.4a2 2 0 0 0 1.8-3L14 8.6V2M6.8 15h10.4',
  palette: 'M12 22a10 10 0 1 1 0-20c5.5 0 10 3.8 10 8.5 0 3-2.5 4.5-5 4.5h-1.8a1.7 1.7 0 0 0-1.2 2.9c.3.4.5.9.5 1.4 0 1.5-1.3 2.7-2.5 2.7zM7 13a1 1 0 1 0 0-2 1 1 0 0 0 0 2zM9.5 8.5a1 1 0 1 0 0-2 1 1 0 0 0 0 2zM15 7.5a1 1 0 1 0 0-2 1 1 0 0 0 0 2z',
  folder: 'M3 7a2 2 0 0 1 2-2h4l2 2.5h8a2 2 0 0 1 2 2V18a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z',
  download: 'M12 3v12M7.5 10.5 12 15l4.5-4.5M4 19h16',
  upload: 'M12 15V3M7.5 7.5 12 3l4.5 4.5M4 19h16',
  lock: 'M6 11h12a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1v-8a1 1 0 0 1 1-1zM8 11V7a4 4 0 0 1 8 0v4',
  external: 'M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6M15 3h6v6M10 14 21 3',
  help: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM9.1 9a3 3 0 0 1 5.8 1c0 2-3 3-3 3M12 17h.01',
  globe: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM2 12h20M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z',
  megaphone: 'M3 11l18-5v12L3 14v-3zM11.6 16.8a3 3 0 1 1-5.8-1.6',
  alert: 'M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h16.9a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0zM12 9v4M12 17h.01',
  clock: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM12 6v6l4 2',
  arrowRight: 'M5 12h14M13 6l6 6-6 6',
  chevronDown: 'M6 9l6 6 6-6',
  check: 'M20 6 9 17l-5-5',
  sliders: 'M21 4h-7M10 4H3M21 12h-9M8 12H3M21 20h-5M12 20H3M14 2v4M8 10v4M16 18v4',
  bell: 'M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9M13.7 21a2 2 0 0 1-3.4 0',
  inbox: 'M22 12h-6l-2 3h-4l-2-3H2M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z',
  checkSquare: 'M9 11l3 3L22 4M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11',
  message: 'M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z',
  at: 'M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM16 8v5a3 3 0 0 0 6 0v-1a10 10 0 1 0-3.92 7.94',
  user: 'M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z',
  // Distinct from their neighbours in the menu: Invoices ≠ Quotes, Assets ≠ Documents, Launch checklist ≠ Tasks.
  receipt: 'M4 2v20l2-1 2 1 2-1 2 1 2-1 2 1 2-1 2 1V2l-2 1-2-1-2 1-2-1-2 1-2-1-2 1zM16 8h-6a2 2 0 1 0 0 4h4a2 2 0 1 1 0 4H8M12 17.5v-11',
  archive: 'M3 3h18a1 1 0 0 1 1 1v3a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1zM4 8v11a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8M10 12h4',
  listChecks: 'M3 17l2 2 4-4M3 7l2 2 4-4M13 6h8M13 12h8M13 18h8',
};

export function Icon({ name, size = 16 }) {
  return (
    <svg
      className="icon" width={size} height={size} viewBox="0 0 24 24" fill="none"
      stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"
    >
      <path d={ICON_PATHS[name] || ''} />
    </svg>
  );
}

// ---- data loading hook ------------------------------------------------------
export function useLoad(loader, deps = []) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(true);
  const [tick, setTick] = useState(0);
  const reload = useCallback(() => setTick((t) => t + 1), []);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    loader()
      .then((d) => alive && (setData(d), setError(null)))
      .catch((e) => alive && setError(e.message))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tick, ...deps]);

  return { data, error, loading, reload };
}

// ---- badges -----------------------------------------------------------------
const STATUS_KIND = {
  draft: 'muted', confirmed: 'info', fulfilled: 'ok', cancelled: 'muted',
  unpaid: 'info', partial: 'warn', paid: 'ok', void: 'muted',
  scheduled: 'info', in_transit: 'warn', delivered: 'ok',
  active: 'info', paused: 'warn', closed: 'muted',
  operational: 'ok', maintenance: 'warn', out_of_service: 'danger',
  pending: 'warn', approved: 'ok', rejected: 'danger',
  requested: 'muted', pulled: 'info', shipped: 'info',
  planned: 'info', ended: 'muted',
  sent: 'info', accepted: 'ok', declined: 'danger', expired: 'muted', issued: 'info', pending_approval: 'warn', logged: 'muted',
};

export function Badge({ kind = 'muted', title, children }) {
  return <span className={`badge ${kind}`} title={title}>{children}</span>;
}

// A stat tile's change against the period before, signed and named for the
// period it is measured against ("▲ +12% vs Aug"). Its color says whether the
// change is good — `good` is 'up' for visits and leads, 'down' for what a lead
// costs, 'neutral' for spend — and the arrow and sign carry the direction for
// anyone who cannot see the color. `points` measures a percentage's change in
// percentage points rather than as a percent of a percent.
export function Delta({ now, before, vs, good = 'up', points = false }) {
  if (now == null || before == null) return null;
  const diff = now - before;
  const dir = diff > 0 ? 'up' : diff < 0 ? 'down' : 'flat';
  if (dir === 'flat') return <span className="delta muted">no change vs {vs}</span>;
  const sign = dir === 'up' ? '▲ +' : '▼ −';
  let size;
  if (points) size = `${Math.abs(diff).toFixed(1)} pts`;
  else if (before === 0) return <span className={`delta ${good === 'up' ? 'ok' : 'muted'}`}>▲ up from 0 in {vs}</span>;
  else {
    const pct = Math.abs(diff / before) * 100;
    size = `${pct < 10 ? pct.toFixed(1) : Math.round(pct)}%`;
  }
  const kind = good === 'neutral' ? 'muted' : dir === good ? 'ok' : 'danger';
  return <span className={`delta ${kind}`}>{sign}{size} vs {vs}</span>;
}

// Spend against a limit. Same thresholds as the budget meters on Expenses:
// amber past 85%, red once over.
export function SpendMeter({ spent, budget }) {
  if (!budget) return null;
  const state = spent > budget ? 'over' : spent > budget * 0.85 ? 'warn' : '';
  return (
    <div className={`meter ${state}`} title={`${Math.round((spent / budget) * 100)}% of the monthly budget`}>
      <i style={{ width: `${Math.min((spent / budget) * 100, 100)}%` }} />
    </div>
  );
}

export function StatusBadge({ status }) {
  return <Badge kind={STATUS_KIND[status] || 'muted'}>{String(status).replace(/_/g, ' ')}</Badge>;
}

// Source status of a planning figure (budgets, site inputs, markets, the
// equipment schedule). Exactly three states, labeled exactly like this.
export const SOURCE_LABELS = { confirmed: 'Confirmed', estimate: 'Estimate', needs_number: 'Needs a number' };
const SOURCE_KIND = { confirmed: 'ok', estimate: 'warn', needs_number: 'danger' };

export function SourceBadge({ status, note }) {
  if (!status) return null;
  return (
    <span className={`badge ${SOURCE_KIND[status] || 'muted'}`} title={note || undefined}>
      {SOURCE_LABELS[status] || status}
    </span>
  );
}

export const SOURCE_OPTIONS = Object.entries(SOURCE_LABELS).map(([value, label]) => ({ value, label }));

// Renewal status of a domain in the asset locker. The server works it out from
// the expiry date and auto-renew (routes/locker.js), so the locker page and
// the dashboard read the same answer; these only put it into words.
export const RENEWAL_ALERTS = ['expired', 'check', 'due'];

const days = (n) => `${n} day${n === 1 ? '' : 's'}`;

export function renewalText(d) {
  const n = d.days_left;
  switch (d.renewal) {
    case 'expired': return n === -1 ? 'expired yesterday' : `expired ${days(-n)} ago`;
    case 'check': return 'auto-renew date has passed';
    case 'due': return n === 0 ? 'expires today' : `expires in ${days(n)}`;
    case 'unknown': return 'expiry not recorded';
    default: return d.auto_renew ? 'auto-renews' : 'manual renewal';
  }
}

const RENEWAL_KIND = { expired: 'danger', check: 'warn', due: 'warn', unknown: 'muted' };
const RENEWAL_HINT = {
  check: 'Auto-renew is on, but the recorded expiry date has passed. A declined card is how '
    + 'auto-renew fails: confirm it renewed at the registrar, then record the new date.',
  due: 'Auto-renew is off — someone has to renew this at the registrar.',
  unknown: 'Record the expiry date so the dashboard can warn before it lapses.',
};

export function RenewalBadge({ domain: d }) {
  const text = renewalText(d);
  const kind = RENEWAL_KIND[d.renewal] || (d.auto_renew ? 'ok' : 'muted');
  return (
    <Badge kind={kind} title={RENEWAL_HINT[d.renewal]}>
      {d.renewal === 'check' ? 'confirm renewal' : text}
    </Badge>
  );
}

// ---- modal ------------------------------------------------------------------
export function Modal({ title, onClose, children, footer, size }) {
  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal ${size || ''}`} role="dialog" aria-modal="true" aria-label={title}>
        <div className="modal-head">
          <h2>{title}</h2>
          <button className="icon-btn" onClick={onClose} aria-label="Close">
            <Icon name="x" />
          </button>
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>
  );
}

// ---- menu -------------------------------------------------------------------
// One button that opens a short list: the exports and downloads a page offers
// sit behind it, so the page's main action is the one that stands out. It
// closes on a choice, a click anywhere else, or Escape.
export function Menu({ label, children }) {
  const ref = useRef(null);
  useEffect(() => {
    const close = (e) => {
      const menu = ref.current;
      if (!menu?.open) return;
      if (e.type === 'keydown' ? e.key === 'Escape' : !menu.contains(e.target)) menu.open = false;
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', close);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', close);
    };
  }, []);
  return (
    <details className="menu" ref={ref}>
      <summary className="btn">{label} <Icon name="chevronDown" size={14} /></summary>
      <div className="menu-panel" onClick={() => { ref.current.open = false; }}>{children}</div>
    </details>
  );
}

// A download in a Menu: its name, and a line on what is in it.
export function MenuLink({ href, title, note }) {
  return (
    <a className="menu-item" href={href}>
      <span className="t">{title}</span>
      {note && <span className="s">{note}</span>}
    </a>
  );
}

// ---- form bits --------------------------------------------------------------
export function Field({ label, hint, children }) {
  return (
    <div className="field">
      {label && <label>{label}</label>}
      {children}
      {hint && <span className="hint">{hint}</span>}
    </div>
  );
}

export function SelectInput({ value, onChange, options, placeholder, ...rest }) {
  return (
    <select className="input" value={value ?? ''} onChange={(e) => onChange(e.target.value)} {...rest}>
      {placeholder !== undefined && <option value="">{placeholder}</option>}
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

export function SearchBox({ value, onChange, placeholder = 'Search…' }) {
  return (
    <div className="searchbox">
      <Icon name="search" size={14} />
      <input className="input" value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} />
    </div>
  );
}

// Guide text (help.js) marks button names and key terms with **double
// asterisks** — the only markup it uses.
export function Rich({ text }) {
  return String(text).split('**').map((part, i) => (i % 2 ? <strong key={i}>{part}</strong> : part));
}

// One page's guide: what it is for, how to use it, and what to know.
export function GuideBody({ guide }) {
  const Steps = guide.ordered ? 'ol' : 'ul';
  return (
    <>
      <p className="guide-summary">{guide.summary}</p>
      <Steps className="guide-steps">
        {guide.steps.map((s, i) => <li key={i}><Rich text={s} /></li>)}
      </Steps>
      {guide.rules.length > 0 && (
        <>
          <div className="section-label">Good to know</div>
          <ul className="guide-rules">
            {guide.rules.map((r, i) => <li key={i}><Rich text={r} /></li>)}
          </ul>
        </>
      )}
    </>
  );
}

// Every page header offers its own guide, so nobody has to go looking for the
// Help page to find out what a page is for.
export function PageHeader({ title, sub, actions }) {
  const guide = guideFor(useLocation().pathname);
  const [helping, setHelping] = useState(false);
  return (
    <div className="page-header">
      <div>
        <h1>{title}</h1>
        {sub && <div className="sub">{sub}</div>}
      </div>
      {(actions || guide) && (
        <div className="page-actions">
          {guide && (
            <button className="btn ghost help-btn icon-only" onClick={() => setHelping(true)} title="How this page works">
              <Icon name="help" size={18} /><span className="sr-only">How this page works</span>
            </button>
          )}
          {actions}
        </div>
      )}
      {helping && (
        <Modal
          title={`${guide.title} — how it works`}
          onClose={() => setHelping(false)}
          footer={
            <>
              <Link className="btn" to={`/help#${guide.id}`}>Open the full guide</Link>
              <button className="btn primary" onClick={() => setHelping(false)}>Got it</button>
            </>
          }
        >
          <GuideBody guide={guide} />
        </Modal>
      )}
    </div>
  );
}

// Tabs that are pages of their own, each at its own address, so a link from
// the dashboard or a bookmark opens the right one, and each keeps its own
// "How this page works".
export function PageTabs({ label, tabs }) {
  return (
    <nav className="tabs" aria-label={label}>
      {tabs.map((t) => <NavLink key={t.to} to={t.to} end={t.end}>{t.label}</NavLink>)}
    </nav>
  );
}

// Assets: the team's own files, links and domains; and the website's files,
// copied in by the nightly website check.
export const ASSETS_TABS = [
  { to: '/assets', label: 'Files, links & domains', end: true },
  { to: '/assets/website', label: 'From the website' },
];

// Website analytics, Google Ads and the website's history are the tabs of one
// Marketing page.
export const MARKETING_TABS = [
  { to: '/marketing/website', label: 'Website analytics' },
  { to: '/marketing/ads', label: 'Google Ads' },
  { to: '/marketing/history', label: 'Website history' },
];

export function EmptyState({ children }) {
  return <div className="empty">{children}</div>;
}

// Parses number inputs: returns undefined for empty so validation catches it.
// A detail view named in the address — ?open=ID, from the inbox, a task, a
// search or an email: open it, and take it out of the address on close.
export function useOpenParam(searchParams, setSearchParams, key = 'open') {
  const [openId, setOpenId] = useState(() => (searchParams.get(key) ? Number(searchParams.get(key)) : null));
  useEffect(() => {
    const v = searchParams.get(key);
    if (v) setOpenId(Number(v));
  }, [searchParams, key]);
  const close = () => {
    setOpenId(null);
    if (searchParams.has(key)) {
      const next = new URLSearchParams(searchParams);
      next.delete(key);
      setSearchParams(next, { replace: true });
    }
  };
  return [openId, setOpenId, close];
}

export const num = (v) => (v === '' || v === null || v === undefined ? undefined : Number(v));

// A page's own search box, fed by the search-everything box: `?q=` seeds it,
// and a later `?q=` (the person searched again from the same page) replaces it.
export function useUrlSearch(searchParams) {
  const [q, setQ] = useState(searchParams.get('q') || '');
  useEffect(() => {
    const v = searchParams.get('q');
    if (v !== null) setQ(v);
  }, [searchParams]);
  return [q, setQ];
}
