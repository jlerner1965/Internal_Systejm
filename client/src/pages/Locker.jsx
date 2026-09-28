// Domains & links (the asset locker, in the code and the API) — every domain
// AragoCor owns, and links to where things live: the RFP tracker, the audit
// history, the shared drive.
//
// It holds addresses and names, never passwords: a login lives in a password
// manager, and the locker says who holds it. Files themselves go in Documents.
import { useState } from 'react';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import {
  useLoad, PageHeader, Modal, Field, SelectInput, SearchBox, EmptyState, Icon, RenewalBadge,
} from '../components/ui.jsx';
import { fmtDate } from '../format.js';

// Starting shelves for the link library. Categories are free text; these are
// only suggestions, offered after the ones the locker already uses.
const SUGGESTED_CATEGORIES = [
  'Sales & bids', 'Finance & audit', 'Compliance', 'Operations', 'Marketing', 'Legal', 'IT & accounts',
];

const lastChanged = (row) =>
  row.updated_by_name ? `Last changed ${fmtDate(row.updated_at)} by ${row.updated_by_name}` : undefined;

// Where a link actually goes, shown under its title so nobody has to hover to
// find out where a click will land.
const hostOf = (url) => {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
};

const matches = (needle, ...fields) =>
  !needle || fields.some((f) => f && String(f).toLowerCase().includes(needle));

const counted = (shown, all, needle) => (needle ? `${shown} of ${all}` : all);

/* ------------------------------------------------------------------ forms */

function DomainForm({ initial, onClose, onSaved }) {
  const isNew = !initial.id;
  const [form, setForm] = useState({
    domain: initial.domain || '', purpose: initial.purpose || '',
    registrar: initial.registrar || '', dns_host: initial.dns_host || '',
    expires_on: initial.expires_on || '', auto_renew: !!initial.auto_renew,
    managed_by: initial.managed_by || '', notes: initial.notes || '',
  });
  const [error, setError] = useState(null);
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));

  const submit = async (e) => {
    e.preventDefault();
    setError(null);
    try {
      await api(isNew ? '/locker/domains' : `/locker/domains/${initial.id}`, {
        method: isNew ? 'POST' : 'PUT',
        body: form,
      });
      onSaved();
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <Modal title={isNew ? 'Add a domain' : `Edit ${initial.domain}`} onClose={onClose}>
      <form onSubmit={submit}>
        <div className="form-grid">
          <Field label="Domain" hint="Pasting the web address works too">
            <input className="input" value={form.domain} onChange={(e) => set('domain', e.target.value)}
              placeholder="aragocorminerals.com" autoFocus />
          </Field>
          <Field label="Used for">
            <input className="input" value={form.purpose} onChange={(e) => set('purpose', e.target.value)}
              placeholder="Website and email" />
          </Field>
          <Field label="Registrar" hint="Where it is renewed">
            <input className="input" value={form.registrar} onChange={(e) => set('registrar', e.target.value)}
              placeholder="GoDaddy, Namecheap…" />
          </Field>
          <Field label="DNS managed at" hint="Often the registrar">
            <input className="input" value={form.dns_host} onChange={(e) => set('dns_host', e.target.value)}
              placeholder="Cloudflare" />
          </Field>
          <Field label="Expires on">
            <input className="input" type="date" value={form.expires_on} onChange={(e) => set('expires_on', e.target.value)} />
          </Field>
          <Field label="Auto-renew">
            <SelectInput value={form.auto_renew ? 'yes' : 'no'} onChange={(v) => set('auto_renew', v === 'yes')}
              options={[{ value: 'no', label: 'No — renewed by hand' }, { value: 'yes', label: 'Yes' }]} />
          </Field>
          <div className="full">
            <Field label="Managed by" hint="Who holds the registrar login — a name, never the password">
              <input className="input" value={form.managed_by} onChange={(e) => set('managed_by', e.target.value)} />
            </Field>
          </div>
          <div className="full">
            <Field label="Notes">
              <textarea className="input" value={form.notes} onChange={(e) => set('notes', e.target.value)} />
            </Field>
          </div>
        </div>
        {!isNew && lastChanged(initial) && <p className="form-note">{lastChanged(initial)}</p>}
        {error && <div className="form-error">{error}</div>}
        <div className="modal-foot" style={{ padding: '4px 0 14px', borderTop: 'none' }}>
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn primary">{isNew ? 'Add domain' : 'Save changes'}</button>
        </div>
      </form>
    </Modal>
  );
}

function LinkForm({ initial, categories, onClose, onSaved }) {
  const isNew = !initial.id;
  const [form, setForm] = useState({
    title: initial.title || '', url: initial.url || '', category: initial.category || '',
    owner: initial.owner || '', notes: initial.notes || '',
  });
  const [error, setError] = useState(null);
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));

  const submit = async (e) => {
    e.preventDefault();
    setError(null);
    try {
      await api(isNew ? '/locker/links' : `/locker/links/${initial.id}`, {
        method: isNew ? 'POST' : 'PUT',
        body: form,
      });
      onSaved();
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <Modal title={isNew ? 'Add a link' : `Edit ${initial.title}`} onClose={onClose}>
      <form onSubmit={submit}>
        <Field label="Title">
          <input className="input" value={form.title} onChange={(e) => set('title', e.target.value)}
            placeholder="RFP tracker" autoFocus />
        </Field>
        <Field label="Link" hint="Its web address. For a file itself, use Documents → Add a file instead.">
          {/* Not type="url": the browser would refuse "docs.google.com/…" before
              the server could take it as https. */}
          <input className="input" inputMode="url" value={form.url} onChange={(e) => set('url', e.target.value)}
            placeholder="https://docs.google.com/spreadsheets/…" />
        </Field>
        <Field label="Category" hint="Pick one already in use, or type a new one">
          <input className="input" list="locker-categories" value={form.category}
            onChange={(e) => set('category', e.target.value)} placeholder="Sales & bids" />
          <datalist id="locker-categories">
            {categories.map((c) => <option key={c} value={c} />)}
          </datalist>
        </Field>
        <Field label="Owner" hint="Who keeps it current">
          <input className="input" value={form.owner} onChange={(e) => set('owner', e.target.value)} />
        </Field>
        <Field label="Notes" hint="What it is, and who can grant access — never a password">
          <textarea className="input" value={form.notes} onChange={(e) => set('notes', e.target.value)} />
        </Field>
        {!isNew && lastChanged(initial) && <p className="form-note">{lastChanged(initial)}</p>}
        {error && <div className="form-error">{error}</div>}
        <div className="modal-foot" style={{ padding: '4px 0 14px', borderTop: 'none' }}>
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn primary">{isNew ? 'Add link' : 'Save changes'}</button>
        </div>
      </form>
    </Modal>
  );
}

/* ---------------------------------------------------------------- the page */

export default function Locker() {
  const { can } = useAuth();
  const canEdit = can('manager');
  const domains = useLoad(() => api('/locker/domains'));
  const links = useLoad(() => api('/locker/links'));
  const [q, setQ] = useState('');
  const [editingDomain, setEditingDomain] = useState(null);
  const [editingLink, setEditingLink] = useState(null);
  const [banner, setBanner] = useState(null);

  const needle = q.trim().toLowerCase();
  const allDomains = domains.data || [];
  const allLinks = links.data || [];
  const shownDomains = allDomains.filter((d) =>
    matches(needle, d.domain, d.purpose, d.registrar, d.dns_host, d.managed_by, d.notes));
  const shownLinks = allLinks.filter((l) =>
    matches(needle, l.title, l.url, l.category, l.owner, l.notes));

  // One shelf per category, matched without regard to case so "Finance" and
  // "finance" do not split. The list arrives sorted by category, then title.
  const shelves = [];
  const shelfByKey = new Map();
  for (const l of shownLinks) {
    const key = l.category.toLowerCase();
    if (!shelfByKey.has(key)) {
      const shelf = { key, name: l.category, links: [] };
      shelfByKey.set(key, shelf);
      shelves.push(shelf);
    }
    shelfByKey.get(key).links.push(l);
  }

  // The categories in use come first, so a new link lands on an existing shelf
  // rather than starting a near-copy of one.
  const categories = [];
  for (const c of [...allLinks.map((l) => l.category), ...SUGGESTED_CATEGORIES]) {
    if (!categories.some((x) => x.toLowerCase() === c.toLowerCase())) categories.push(c);
  }

  const remove = async (path, question, reload) => {
    if (!window.confirm(question)) return;
    setBanner(null);
    try {
      await api(path, { method: 'DELETE' });
      reload();
    } catch (err) {
      setBanner(err.message);
    }
  };

  const error = domains.error || links.error || banner;

  return (
    <>
      <PageHeader
        title="Domains & links"
        sub="Every domain AragoCor owns, and links to where things live — the RFP tracker, audit history, shared folders"
        actions={<SearchBox value={q} onChange={setQ} placeholder="Search domains and links…" />}
      />
      {error && <div className="banner error">{error}</div>}

      <div className="locker-head">
        <h2>Domains {domains.data && <span className="count">{counted(shownDomains.length, allDomains.length, needle)}</span>}</h2>
        {canEdit && <button className="btn" onClick={() => setEditingDomain({})}>Add domain</button>}
      </div>
      <div className="card table-wrap">
        <table className="table">
          <thead>
            <tr><th>Domain</th><th>Registrar</th><th>Expires</th><th>Managed by</th><th>Notes</th>{canEdit && <th />}</tr>
          </thead>
          <tbody>
            {shownDomains.map((d) => (
              <tr key={d.id} title={lastChanged(d)}>
                <td>
                  <a className="strong" href={`https://${d.domain}`} target="_blank" rel="noopener noreferrer">{d.domain}</a>
                  {d.purpose && <div className="cell-sub">{d.purpose}</div>}
                </td>
                <td>
                  {d.registrar || <span className="dim">—</span>}
                  {d.dns_host && <div className="cell-sub">DNS at {d.dns_host}</div>}
                </td>
                <td>
                  <div>{d.expires_on ? fmtDate(d.expires_on) : <span className="dim">—</span>}</div>
                  <RenewalBadge domain={d} />
                </td>
                <td>{d.managed_by || <span className="dim">—</span>}</td>
                <td className="dim" style={{ maxWidth: 260 }}>{d.notes || '—'}</td>
                {canEdit && (
                  <td className="row-actions">
                    <button className="btn small ghost" onClick={() => setEditingDomain(d)}>Edit</button>
                    <button className="btn small ghost" onClick={() => remove(
                      `/locker/domains/${d.id}`,
                      `Remove ${d.domain} from the list? Only this record goes — nothing changes at the registrar.`,
                      domains.reload
                    )}>Delete</button>
                  </td>
                )}
              </tr>
            ))}
            {domains.data && shownDomains.length === 0 && (
              <tr><td colSpan={6}>
                <EmptyState>
                  {needle
                    ? `No domains match “${q.trim()}”.`
                    : 'No domains recorded yet. Add each one AragoCor holds, with its registrar and expiry date — the date is what lets the dashboard warn before a domain lapses.'}
                </EmptyState>
              </td></tr>
            )}
          </tbody>
        </table>
      </div>

      <div className="locker-head">
        <h2>Links {links.data && <span className="count">{counted(shownLinks.length, allLinks.length, needle)}</span>}</h2>
        {canEdit && <button className="btn" onClick={() => setEditingLink({})}>Add link</button>}
      </div>
      {links.data && shelves.length === 0 && (
        <div className="card">
          <EmptyState>
            {needle
              ? `No links match “${q.trim()}”.`
              : 'No links yet. Add the places people otherwise ask for in chat — the RFP tracker, the audit history, the shared drive.'}
          </EmptyState>
        </div>
      )}
      <div className="locker-grid">
        {shelves.map((shelf) => (
          <div className="card" key={shelf.key}>
            <div className="card-title">{shelf.name} <span className="hint">{shelf.links.length}</span></div>
            <div className="card-body">
              <ul className="locker-links">
                {shelf.links.map((l) => (
                  <li key={l.id}>
                    <div className="body">
                      <a className="title" href={l.url} target="_blank" rel="noopener noreferrer" title={l.url}>
                        <span>{l.title}</span>
                        <Icon name="external" size={12} />
                      </a>
                      <div className="meta" title={lastChanged(l)}>
                        {hostOf(l.url)}{l.owner ? ` · Owner: ${l.owner}` : ''}
                      </div>
                      {l.notes && <div className="notes">{l.notes}</div>}
                    </div>
                    {canEdit && (
                      <div className="actions">
                        <button className="btn small ghost" onClick={() => setEditingLink(l)}>Edit</button>
                        <button className="btn small ghost" onClick={() => remove(
                          `/locker/links/${l.id}`, `Remove the link “${l.title}”?`, links.reload
                        )}>Delete</button>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          </div>
        ))}
      </div>

      {editingDomain && (
        <DomainForm initial={editingDomain} onClose={() => setEditingDomain(null)}
          onSaved={() => { setEditingDomain(null); domains.reload(); }} />
      )}
      {editingLink && (
        <LinkForm initial={editingLink} categories={categories} onClose={() => setEditingLink(null)}
          onSaved={() => { setEditingLink(null); links.reload(); }} />
      )}
    </>
  );
}
