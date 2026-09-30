// Assets → From the website: every file the company website uses — the
// technical data sheets, brochures, white papers, photos, logos and videos —
// as the nightly website check found and copied them (worker/src/website.js).
//
// A file shows from its copy here once it is copied, and from the website
// until then. The same picture in two formats (a JPG and a WebP) or the same
// video in two (MP4 and WebM) is one card with both; a brochure shows its
// cover. Nothing here changes the website.
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import {
  useLoad, PageHeader, PageTabs, ASSETS_TABS, SearchBox, EmptyState, Icon, Badge, Modal, useUrlSearch,
} from '../components/ui.jsx';
import { timeAgo } from '../components/hub.jsx';
import { PdfThumb } from '../components/PdfThumb.jsx';
import { fmtDate } from '../format.js';

const GROUPS = [
  { key: 'tds', title: 'Technical data sheets', show: 'documents' },
  { key: 'brochure', title: 'Brochures', show: 'documents' },
  { key: 'paper', title: 'White papers & briefs', show: 'documents' },
  { key: 'photo', title: 'Photos & images', show: 'images' },
  { key: 'video', title: 'Videos', show: 'videos' },
  { key: 'logo', title: 'Logos & icons', show: 'images' },
];
const SHOW = [
  { key: 'all', label: 'All' },
  { key: 'documents', label: 'Documents' },
  { key: 'images', label: 'Images' },
  { key: 'videos', label: 'Videos' },
];
// Which format a card opens first when the website has it in more than one.
const PREFER = ['pdf', 'jpg', 'jpeg', 'png', 'mp4', 'webp', 'avif', 'gif', 'webm'];

const fmtBytes = (n) => (n == null ? '' : n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1048576).toFixed(1)} MB`);
const extOf = (path) => (/\.([a-z0-9]+)$/i.exec(path) || [])[1]?.toLowerCase() || '';
const stemOf = (path) => String(path).replace(/\.[a-z0-9]+$/i, '');
const baseOf = (path) => stemOf(path).split('/').pop();

// The copy here when there is one (named by its version, so a new copy is
// never an old one from the browser's cache); the website's own until then.
const srcOf = (f, site) => (f.v ? `/api/website/files/${f.id}/file?v=${f.v}` : `${site}${f.path}`);
const downloadOf = (f) => `/api/website/files/${f.id}/file?v=${f.v}&download=1`;

/**
 * One card per thing: formats of the same file together, brochure covers on
 * their brochures, and whatever has left the website on a shelf of its own.
 */
function cardsOf(files) {
  const byStem = new Map();
  for (const f of files) {
    const key = `${f.kind}:${stemOf(f.path)}:${f.gone_at ? 'gone' : 'live'}`;
    if (!byStem.has(key)) byStem.set(key, []);
    byStem.get(key).push(f);
  }
  const cards = [...byStem.values()].map((formats) => {
    formats.sort((a, b) => PREFER.indexOf(extOf(a.path)) - PREFER.indexOf(extOf(b.path)));
    const main = formats[0];
    return {
      key: main.path, main, formats, group: main.group, gone: !!main.gone_at,
      title: formats.find((f) => f.alt)?.alt || main.title,
      pages: [...new Set(formats.flatMap((f) => f.pages))].sort(),
    };
  });
  const covers = new Map(cards.filter((c) => c.group === 'cover' && !c.gone).map((c) => [baseOf(c.main.path), c]));
  const used = new Set();
  for (const c of cards) {
    if (c.group !== 'brochure' || c.gone) continue;
    const cover = covers.get(baseOf(c.main.path));
    if (cover) { c.cover = cover; used.add(cover); }
  }
  return cards
    .filter((c) => !used.has(c))
    .map((c) => (c.group === 'cover' ? { ...c, group: 'photo' } : c))
    .sort((a, b) => a.title.localeCompare(b.title));
}

const matches = (needle, c) => !needle || [c.title, c.main.path, c.main.alt, ...c.pages]
  .some((v) => v && String(v).toLowerCase().includes(needle));

// A picture, the brochure's cover, or a PDF's first page drawn like Google
// Drive shows a document. A PDF not copied yet (so still on the website) or
// one that cannot be drawn gets no preview box at all, rather than a box
// saying PDF.
function Preview({ card, site, onFail }) {
  const { main } = card;
  if (main.kind === 'video') {
    return (
      <div className="asset-preview site-video">
        {/* #t=0.1 shows the first frame where the browser would show nothing. */}
        <video controls preload="metadata" playsInline aria-label={card.title}>
          {card.formats.map((f) => <source key={f.id} src={`${srcOf(f, site)}#t=0.1`} type={f.content_type || undefined} />)}
        </video>
      </div>
    );
  }
  const image = main.kind === 'image' ? main : card.cover?.main;
  return (
    <a className={`asset-preview${image ? '' : ' doc'}`} href={srcOf(main, site)} target="_blank" rel="noopener noreferrer" tabIndex={-1} aria-hidden="true">
      {image
        ? <img src={srcOf(image, site)} alt="" loading="lazy" />
        : <PdfThumb url={srcOf(main, site)} onFail={onFail} />}
    </a>
  );
}

function StatusBadges({ card }) {
  const { main } = card;
  if (card.gone) return <Badge kind="muted" title="The website no longer uses it; the copy here stays">Off the website since {fmtDate(main.gone_at)}</Badge>;
  if (main.status === 'failed') return <Badge kind="danger" title={main.error || undefined}>Copy failed — tried again next check</Badge>;
  if (main.status === 'too_large') return <Badge kind="muted" title={main.error || undefined}>Too large to copy — open it on the website</Badge>;
  if (main.status === 'pending') return <Badge kind="warn" title="Shown from the website until it is copied">{main.v ? 'Changed — copying again' : 'Not copied yet'}</Badge>;
  return null;
}

function Versions({ card, onClose }) {
  const { main } = card;
  return (
    <Modal title={`${card.title} — versions`} onClose={onClose}>
      <p className="form-note">
        Each time the website’s file changed, the check kept a new copy. The earlier copies stay here even after the website replaces the file.
      </p>
      <ul className="locker-links">
        {main.versions.map((v) => (
          <li key={v.id}>
            <div className="body">
              <strong>{v.current ? 'The website’s file now' : 'Earlier copy'}</strong>
              <div className="meta">
                Copied {fmtDate(v.copied_at)}{v.last_copied_at ? `, and again ${fmtDate(v.last_copied_at)} when the website went back to it` : ''} · {fmtBytes(v.bytes)}
              </div>
            </div>
            <div className="actions">
              <a className="btn small ghost" href={`/api/website/files/${main.id}/file?version=${v.id}`} target="_blank" rel="noopener noreferrer">Open</a>
              <a className="btn small ghost" href={`/api/website/files/${main.id}/file?version=${v.id}&download=1`} download>Download</a>
            </div>
          </li>
        ))}
      </ul>
    </Modal>
  );
}

function Card({ card, site, onVersions }) {
  const { main } = card;
  const size = card.formats.map((f) => f.bytes).filter((b) => b != null);
  const copied = card.formats.filter((f) => f.v);
  const [noPreview, setNoPreview] = useState(false);
  return (
    <div className={`asset${card.gone ? ' gone' : ''}`}>
      {!noPreview && <Preview card={card} site={site} onFail={() => setNoPreview(true)} />}
      <div className="asset-body">
        <a className="asset-title" href={srcOf(main, site)} target="_blank" rel="noopener noreferrer" title={card.title}>{card.title}</a>
        <div className="meta">
          {card.formats.map((f) => extOf(f.path).toUpperCase()).join(' · ')}
          {size.length ? ` · ${fmtBytes(Math.min(...size))}` : ''}
          {main.versions.length > 1 ? ` · ${main.versions.length} versions` : ''}
          {main.changed_at ? ` · changed ${fmtDate(main.changed_at)}` : ''}
        </div>
        <div className="site-status"><StatusBadges card={card} /></div>
        {card.pages.length > 0 && (
          <div className="site-pages" title={card.pages.join('\n')}>
            On {card.pages.slice(0, 3).map((p, i) => (
              <span key={p}>{i ? ', ' : ''}<a href={`${site}${p}`} target="_blank" rel="noopener noreferrer">{p === '/' ? 'the home page' : p}</a></span>
            ))}
            {card.pages.length > 3 && ` and ${card.pages.length - 3} more`}
          </div>
        )}
      </div>
      <div className="asset-actions">
        {copied.length > 0 && copied.map((f) => (
          <a key={f.id} className="btn small ghost" href={downloadOf(f)} download
            title={`Download the ${extOf(f.path).toUpperCase()} copy`}>
            {copied.length > 1 ? extOf(f.path).toUpperCase() : 'Download'}
          </a>
        ))}
        {card.cover?.main.v && (
          <a className="btn small ghost" href={downloadOf(card.cover.main)} download title="Download the cover image">Cover</a>
        )}
        {!card.gone && (
          <a className="btn small ghost" href={`${site}${main.path}`} target="_blank" rel="noopener noreferrer" title="Open it on the website">
            Website <Icon name="external" size={12} />
          </a>
        )}
        {main.versions.length > 1 && <button className="btn small ghost" onClick={() => onVersions(card)}>Versions</button>}
      </div>
    </div>
  );
}

export default function WebsiteFiles() {
  const { can } = useAuth();
  const isManager = can('manager');
  const { data, error, reload } = useLoad(() => api('/website/files'));
  const [searchParams] = useSearchParams();
  const [q, setQ] = useUrlSearch(searchParams);
  const [show, setShow] = useState('all');
  const [busy, setBusy] = useState(null);
  const [banner, setBanner] = useState(null);
  const [versions, setVersions] = useState(null);

  const site = data?.site || 'https://www.aragocorminerals.com';
  const files = data?.files || [];
  const cards = cardsOf(files);
  const needle = q.trim().toLowerCase();
  const shown = cards.filter((c) => matches(needle, c));
  const live = shown.filter((c) => !c.gone);
  const gone = shown.filter((c) => c.gone && (show === 'all' || GROUPS.find((g) => g.key === c.group)?.show === show));
  const waiting = files.filter((f) => f.status === 'pending' && !f.gone_at).length;
  const onSite = files.filter((f) => !f.gone_at).length;
  const checked = data?.checked;

  const run = async (path, label) => {
    setBusy(label);
    setBanner(null);
    try {
      const r = await api(path, { method: 'POST' });
      setBanner({ kind: 'ok', text: `Done: ${r.message}` });
    } catch (err) {
      setBanner({ kind: 'error', text: err.message });
    } finally {
      setBusy(null);
      reload();
    }
  };

  return (
    <>
      <PageHeader
        title="Assets"
        sub={<>Reusable files: every file on the company website (data sheets, brochures, white papers, photos and videos), copied here each night with the earlier versions kept. Numbered business papers are in <Link to="/documents">Documents</Link>.</>}
        actions={
          <>
            <SearchBox value={q} onChange={setQ} placeholder="Search the website’s files…" />
            {isManager && (
              <button className="btn" disabled={!!busy} onClick={() => run('/website/check', 'check')}>
                {busy === 'check' ? 'Checking the website…' : 'Check the website now'}
              </button>
            )}
          </>
        }
      />
      <PageTabs label="Assets" tabs={ASSETS_TABS} />
      {error && <div className="banner error">{error}</div>}
      {banner && <div className={`banner ${banner.kind}`}>{banner.text}</div>}
      {checked && !checked.ok && (
        <div className="banner warn">The last website check ran into a problem ({fmtDate(checked.finished_at)}): {checked.message}</div>
      )}

      {data && (
        <div className="site-summary">
          <span>
            <a href={site} target="_blank" rel="noopener noreferrer">{site.replace(/^https?:\/\//, '')}</a>
            {' · '}{onSite} files on the website
            {' · '}{checked ? `checked ${timeAgo(checked.finished_at)}` : 'not checked yet — the first check runs tonight'}
          </span>
          {waiting > 0 && (
            <span className="dim">
              {waiting} waiting to be copied (12 an hour)
              {isManager && (
                <button className="btn small ghost" disabled={!!busy} onClick={() => run('/website/copy', 'copy')}>
                  {busy === 'copy' ? 'Copying…' : 'Copy the next files now'}
                </button>
              )}
            </span>
          )}
        </div>
      )}

      <div className="list-tools">
        <div className="seg" role="group" aria-label="Show">
          {SHOW.map((s) => (
            <button key={s.key} className={show === s.key ? 'active' : ''} aria-pressed={show === s.key} onClick={() => setShow(s.key)}>{s.label}</button>
          ))}
        </div>
        {needle && <span className="dim">{shown.length} of {cards.length} match “{q.trim()}”</span>}
      </div>

      {data && cards.length === 0 && (
        <div className="card">
          <EmptyState>
            No website files yet. The website check runs early each morning{isManager ? <> — or press <strong>Check the website now</strong></> : ''}; it finds every data sheet, brochure, photo and video the website’s pages use and copies them here.
          </EmptyState>
        </div>
      )}
      {data && cards.length > 0 && shown.length === 0 && (
        <div className="card"><EmptyState>Nothing from the website matches “{q.trim()}”.</EmptyState></div>
      )}

      {GROUPS.filter((g) => show === 'all' || g.show === show).map((g) => {
        const items = live.filter((c) => c.group === g.key);
        if (!items.length) return null;
        return (
          <section className="asset-shelf" key={g.key}>
            <h3>{g.title} <span className="count">{items.length}</span></h3>
            <div className={`asset-grid site-grid${g.key === 'video' ? ' site-videos' : ''}`}>
              {items.map((c) => <Card key={c.key} card={c} site={site} onVersions={setVersions} />)}
            </div>
          </section>
        );
      })}
      {gone.length > 0 && (
        <section className="asset-shelf">
          <h3>No longer on the website <span className="count">{gone.length}</span></h3>
          <div className="asset-grid site-grid">
            {gone.map((c) => <Card key={`gone:${c.key}`} card={c} site={site} onVersions={setVersions} />)}
          </div>
        </section>
      )}

      {versions && <Versions card={versions} onClose={() => setVersions(null)} />}
    </>
  );
}
