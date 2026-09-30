// Assets (the asset locker, in the code and the API) — everything AragoCor
// reaches for, on one page: the files (logos, product photos, website images,
// brochures, certificates), links to where things live (the RFP tracker, the
// audit history, the shared drive), and every domain the company owns.
//
// A file's bytes live in the Documents vault, versioned and backed up; here it
// sits on a shelf under the name people know it by. Anyone adds files and
// links; domains and deleting are a manager's. Names and addresses, never
// passwords: a login lives in a password manager, and this page says who
// holds it.
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import {
  useLoad, PageHeader, PageTabs, ASSETS_TABS, Modal, Field, SelectInput, SearchBox, EmptyState, Icon, RenewalBadge, useUrlSearch,
} from '../components/ui.jsx';
import { toBase64 } from '../components/Attachments.jsx';
import { PdfThumb } from '../components/PdfThumb.jsx';
import { fmtDate, personName } from '../format.js';

// Starting shelves. Both are free text; these are only suggestions, offered
// after the ones already in use.
const SUGGESTED_SHELVES = ['Brand', 'Website', 'Product photos', 'Sales material', 'Certifications', 'Templates'];
const SUGGESTED_CATEGORIES = [
  'Sales & bids', 'Finance & audit', 'Compliance', 'Operations', 'Marketing', 'Legal', 'IT & accounts',
];

// What the vault takes, by file extension.
const FORMATS = { pdf: 'pdf', docx: 'docx', pptx: 'pptx', xlsx: 'xlsx', csv: 'csv', png: 'png', jpg: 'jpg', jpeg: 'jpg', webp: 'webp' };
const ACCEPT = '.pdf,.docx,.pptx,.xlsx,.csv,.png,.jpg,.jpeg,.webp';
const MAX_BYTES = 25 * 1024 * 1024;
const IMAGE = new Set(['png', 'jpg', 'jpeg', 'webp']);
const fmtBytes = (n) => (n == null ? '' : n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1048576).toFixed(1)} MB`);
const fileUrl = (f) => `/api/documents/${f.document_id}/file`;

// A picture shows itself and a PDF its first page (as Google Drive does);
// anything else — or a PDF that cannot be drawn — has no preview box, rather
// than a box with its format written in it. The preview is named by when the
// file last changed, so a replaced file never shows the old one's.
function FilePreview({ file: f, onFail }) {
  const preview = `${fileUrl(f)}?v=${encodeURIComponent(f.updated_at || '')}`;
  if (IMAGE.has(f.file_format)) {
    return (
      <a className="asset-preview" href={fileUrl(f)} target="_blank" rel="noopener noreferrer" tabIndex={-1} aria-hidden="true">
        <img src={preview} alt="" loading="lazy" />
      </a>
    );
  }
  if (f.file_format !== 'pdf') return null;
  return (
    <a className="asset-preview doc" href={fileUrl(f)} target="_blank" rel="noopener noreferrer" tabIndex={-1} aria-hidden="true">
      <PdfThumb url={preview} onFail={onFail} />
    </a>
  );
}

function FileCard({ file: f, canEdit, copied, onCopy, onEdit, onDelete }) {
  const [noPreview, setNoPreview] = useState(false);
  return (
    <div className="asset" title={lastChanged(f)}>
      {!noPreview && <FilePreview file={f} onFail={() => setNoPreview(true)} />}
      <div className="asset-body">
        <a className="asset-title" href={fileUrl(f)} target="_blank" rel="noopener noreferrer">{f.title}</a>
        <div className="meta">
          {String(f.file_format || '').toUpperCase()}{f.file_size ? ` · ${fmtBytes(f.file_size)}` : ''}{f.owner ? ` · ${f.owner}` : ''}
        </div>
        {f.notes && <div className="notes">{f.notes}</div>}
        {f.tags && <div className="tags">{f.tags.split(',').map((t) => t.trim()).filter(Boolean).map((t) => <span key={t}>{t}</span>)}</div>}
      </div>
      <div className="asset-actions">
        <a className="btn small ghost" href={`${fileUrl(f)}?download=1`} download title="Download">Download</a>
        <button className="btn small ghost" onClick={onCopy} title="Copy a link colleagues can open">{copied ? 'Copied' : 'Copy link'}</button>
        <button className="btn small ghost" onClick={onEdit}>Edit</button>
        {canEdit && <button className="btn small ghost" onClick={onDelete}>Delete</button>}
      </div>
    </div>
  );
}

const lastChanged = (row) =>
  row.updated_by_name ? `Last changed ${fmtDate(row.updated_at)} by ${personName(row.updated_by_name)}` : undefined;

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

// One shelf per category, matched without regard to case so "Brand" and
// "brand" do not split. Lists arrive sorted by shelf, then title.
function shelve(rows, key) {
  const shelves = [];
  const byKey = new Map();
  for (const r of rows) {
    const k = String(r[key]).toLowerCase();
    if (!byKey.has(k)) {
      const shelf = { key: k, name: r[key], items: [] };
      byKey.set(k, shelf);
      shelves.push(shelf);
    }
    byKey.get(k).items.push(r);
  }
  return shelves;
}

// In use first, then the suggestions, so a new thing lands on an existing
// shelf rather than starting a near-copy of one.
function suggestions(inUse, suggested) {
  const out = [];
  for (const c of [...inUse, ...suggested]) {
    if (c && !out.some((x) => x.toLowerCase() === c.toLowerCase())) out.push(c);
  }
  return out;
}

/* ------------------------------------------------------------------ forms */

function FileForm({ initial, shelves, onClose, onSaved }) {
  const isNew = !initial.id;
  const [form, setForm] = useState({
    title: initial.title || '', shelf: initial.shelf || '', owner: initial.owner || '',
    tags: initial.tags || '', notes: initial.notes || '',
  });
  const [file, setFile] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));

  const pick = (f) => {
    setFile(f);
    // The file's own name is a fair first guess at the title.
    if (f && !form.title.trim()) set('title', f.name.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' '));
  };

  const submit = async (e) => {
    e.preventDefault();
    setError(null);
    const ext = file ? file.name.split('.').pop().toLowerCase() : null;
    if (isNew && !file) return setError('Choose the file to add');
    if (file && !FORMATS[ext]) return setError('PDF, Word, PowerPoint, Excel, CSV or an image (PNG, JPG, WebP)');
    if (file && file.size > MAX_BYTES) return setError('That file is over 25 MB');
    setBusy(true);
    try {
      const body = { ...form };
      if (file) Object.assign(body, { file_base64: await toBase64(file), file_format: FORMATS[ext], filename: file.name });
      await api(isNew ? '/locker/files' : `/locker/files/${initial.id}`, { method: isNew ? 'POST' : 'PUT', body });
      onSaved();
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  return (
    <Modal title={isNew ? 'Add a file' : `Edit ${initial.title}`} onClose={onClose}>
      <form onSubmit={submit}>
        <Field label={isNew ? 'File' : 'Replace the file'} hint={isNew ? 'PDF, Word, PowerPoint, Excel, CSV or an image — up to 25 MB' : 'Optional — the old one stays as a version in Documents'}>
          <input className="input" type="file" accept={ACCEPT} onChange={(e) => pick(e.target.files?.[0] || null)} autoFocus={isNew} />
        </Field>
        <Field label="Name" hint="What people will look for">
          <input className="input" value={form.title} onChange={(e) => set('title', e.target.value)} placeholder="Logo — dark, PNG" autoFocus={!isNew} />
        </Field>
        <Field label="Shelf" hint="Pick one already in use, or type a new one">
          <input className="input" list="asset-shelves" value={form.shelf} onChange={(e) => set('shelf', e.target.value)} placeholder="Brand" />
          <datalist id="asset-shelves">{shelves.map((c) => <option key={c} value={c} />)}</datalist>
        </Field>
        <div className="form-grid">
          <Field label="Owner" hint="Who keeps it current">
            <input className="input" value={form.owner} onChange={(e) => set('owner', e.target.value)} />
          </Field>
          <Field label="Tags" hint="Words search will find">
            <input className="input" value={form.tags} onChange={(e) => set('tags', e.target.value)} placeholder="logo, dark, print" />
          </Field>
        </div>
        <Field label="Notes" hint="Where it is used, what to know before using it">
          <textarea className="input" value={form.notes} onChange={(e) => set('notes', e.target.value)} />
        </Field>
        {!isNew && lastChanged(initial) && <p className="form-note">{lastChanged(initial)}</p>}
        {error && <div className="form-error">{error}</div>}
        <div className="modal-foot" style={{ padding: '4px 0 14px', borderTop: 'none' }}>
          <button type="button" className="btn" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="submit" className="btn primary" disabled={busy}>{busy ? 'Saving…' : isNew ? 'Add file' : 'Save changes'}</button>
        </div>
      </form>
    </Modal>
  );
}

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
        <Field label="Link" hint="Its web address. For a file itself, use Add file instead.">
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

export default function Assets() {
  const { can } = useAuth();
  const canEdit = can('manager');
  const files = useLoad(() => api('/locker/files'));
  const domains = useLoad(() => api('/locker/domains'));
  const links = useLoad(() => api('/locker/links'));
  const [searchParams] = useSearchParams();
  const [q, setQ] = useUrlSearch(searchParams);
  const [editingFile, setEditingFile] = useState(null);
  const [editingDomain, setEditingDomain] = useState(null);
  const [editingLink, setEditingLink] = useState(null);
  const [banner, setBanner] = useState(null);
  const [copied, setCopied] = useState(null);

  const needle = q.trim().toLowerCase();
  const allFiles = files.data || [];
  const allDomains = domains.data || [];
  const allLinks = links.data || [];
  const shownFiles = allFiles.filter((f) => matches(needle, f.title, f.shelf, f.owner, f.tags, f.notes, f.file_format));
  const shownDomains = allDomains.filter((d) =>
    matches(needle, d.domain, d.purpose, d.registrar, d.dns_host, d.managed_by, d.notes));
  const shownLinks = allLinks.filter((l) =>
    matches(needle, l.title, l.url, l.category, l.owner, l.notes));

  const fileShelves = shelve(shownFiles, 'shelf');
  const shelves = shelve(shownLinks, 'category');
  const shelfNames = suggestions(allFiles.map((f) => f.shelf), SUGGESTED_SHELVES);
  const categories = suggestions(allLinks.map((l) => l.category), SUGGESTED_CATEGORIES);

  // A link anyone signed in can open — for a Slack message or an email to a
  // colleague, not for the public web.
  const copyLink = async (f) => {
    try {
      await navigator.clipboard.writeText(`${window.location.origin}${fileUrl(f)}`);
      setCopied(f.id);
      setTimeout(() => setCopied(null), 1500);
    } catch {
      setBanner('Could not copy — open the file and copy its address instead');
    }
  };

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

  const error = files.error || domains.error || links.error || banner;

  return (
    <>
      <PageHeader
        title="Assets"
        sub={<>Reusable files anyone can reach for (logos, photos, brochures, certificates, the website’s files), links to where things live, and the domains we own. Numbered business papers such as quotes, invoices and COAs are in <Link to="/documents">Documents</Link>.</>}
        actions={
          <>
            <SearchBox value={q} onChange={setQ} placeholder="Search files, links and domains…" />
            <button className="btn primary" onClick={() => setEditingFile({})}>Add file</button>
          </>
        }
      />
      <PageTabs label="Assets" tabs={ASSETS_TABS} />
      {error && <div className="banner error">{error}</div>}

      <div className="locker-head">
        <h2>Files {files.data && <span className="count">{counted(shownFiles.length, allFiles.length, needle)}</span>}</h2>
      </div>
      {files.data && fileShelves.length === 0 && (
        <div className="card">
          <EmptyState>
            {needle
              ? `No files match “${q.trim()}”.`
              : 'No files yet. Add the ones people otherwise ask for — the logo files, product photos, the website images, the brochure, the certificates — each on a shelf.'}
          </EmptyState>
        </div>
      )}
      {fileShelves.map((shelf) => (
        <section className="asset-shelf" key={shelf.key}>
          <h3>{shelf.name} <span className="count">{shelf.items.length}</span></h3>
          <div className="asset-grid">
            {shelf.items.map((f) => (
              <FileCard
                key={`${f.id}:${f.updated_at}`} file={f} canEdit={canEdit} copied={copied === f.id}
                onCopy={() => copyLink(f)} onEdit={() => setEditingFile(f)}
                onDelete={() => remove(`/locker/files/${f.id}`, `Take “${f.title}” off the shelf? The file itself stays in Documents.`, files.reload)}
              />
            ))}
          </div>
        </section>
      ))}

      <div className="locker-head">
        <h2>Links {links.data && <span className="count">{counted(shownLinks.length, allLinks.length, needle)}</span>}</h2>
        <button className="btn" onClick={() => setEditingLink({})}>Add link</button>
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
            <div className="card-title">{shelf.name} <span className="hint">{shelf.items.length}</span></div>
            <div className="card-body">
              <ul className="locker-links">
                {shelf.items.map((l) => (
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
                    <div className="actions">
                      <button className="btn small ghost" onClick={() => setEditingLink(l)}>Edit</button>
                      {canEdit && (
                        <button className="btn small ghost" onClick={() => remove(
                          `/locker/links/${l.id}`, `Remove the link “${l.title}”?`, links.reload
                        )}>Delete</button>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        ))}
      </div>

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

      {editingFile && (
        <FileForm initial={editingFile} shelves={shelfNames} onClose={() => setEditingFile(null)}
          onSaved={() => { setEditingFile(null); files.reload(); }} />
      )}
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
