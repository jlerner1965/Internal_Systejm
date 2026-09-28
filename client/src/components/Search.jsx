// Search everything — the one box at the top of every page. Type two letters
// and it finds companies, documents and quotes, samples, files, links,
// domains, spend and the guide, grouped, and takes you there on Enter or a
// click. "/" or Ctrl+K from anywhere puts the cursor in it.
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api.js';
import { GUIDES } from '../help.js';
import { Icon } from './ui.jsx';

const MIN = 2;

function guideHits(q) {
  const needle = q.toLowerCase();
  return GUIDES.filter((g) => [g.title, g.summary, ...(g.steps || [])].some((t) => t && t.toLowerCase().includes(needle)))
    .slice(0, 4)
    .map((g) => ({ id: g.id, title: g.title, sub: 'in the guide', to: `/help?q=${encodeURIComponent(q)}#${g.id}` }));
}

export default function GlobalSearch() {
  const navigate = useNavigate();
  const [q, setQ] = useState('');
  const [groups, setGroups] = useState(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [busy, setBusy] = useState(false);
  const inputRef = useRef(null);
  const boxRef = useRef(null);
  // A phone has no room for the long hint.
  const narrow = typeof window !== 'undefined' && window.innerWidth < 640;

  // Ask the server a beat after the last keystroke, never for one letter.
  useEffect(() => {
    const term = q.trim();
    if (term.length < MIN) { setGroups(null); setBusy(false); return undefined; }
    setBusy(true);
    let stale = false;
    const t = setTimeout(async () => {
      try {
        const found = await api(`/search?q=${encodeURIComponent(term)}`);
        const guide = guideHits(term);
        if (!stale) setGroups(guide.length ? [...found, { kind: 'guide', label: 'Help & guides', items: guide }] : found);
      } catch {
        if (!stale) setGroups([]);
      }
      if (!stale) setBusy(false);
    }, 180);
    return () => { stale = true; clearTimeout(t); };
  }, [q]);

  // "/" or Ctrl/Cmd+K from anywhere; Escape closes; a click outside closes.
  useEffect(() => {
    const onKey = (e) => {
      const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || '') || document.activeElement?.isContentEditable;
      if ((e.key === '/' && !typing) || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k')) {
        e.preventDefault();
        inputRef.current?.focus();
        inputRef.current?.select();
      }
    };
    const onClick = (e) => { if (!boxRef.current?.contains(e.target)) setOpen(false); };
    window.addEventListener('keydown', onKey);
    window.addEventListener('mousedown', onClick);
    return () => { window.removeEventListener('keydown', onKey); window.removeEventListener('mousedown', onClick); };
  }, []);

  const flat = useMemo(() => (groups || []).flatMap((g) => g.items), [groups]);
  useEffect(() => setActive(0), [groups]);

  const go = (item) => {
    setOpen(false);
    setQ('');
    navigate(item.to);
  };
  const onKeyDown = (e) => {
    if (e.key === 'Escape') { setOpen(false); inputRef.current?.blur(); return; }
    if (!flat.length) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => (a + 1) % flat.length); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => (a - 1 + flat.length) % flat.length); }
    else if (e.key === 'Enter') { e.preventDefault(); go(flat[active]); }
  };

  const showing = open && q.trim().length >= MIN;
  let index = -1;
  return (
    <div className={`gsearch${showing ? ' open' : ''}`} ref={boxRef}>
      <Icon name="search" size={15} />
      <input
        ref={inputRef} className="input" value={q} placeholder={narrow ? 'Search everything…' : 'Search everything — a company, a quote, a file…'}
        aria-label="Search everything" aria-expanded={showing}
        onChange={(e) => { setQ(e.target.value); setOpen(true); }} onFocus={() => setOpen(true)} onKeyDown={onKeyDown}
      />
      <kbd className="gsearch-key" aria-hidden="true">/</kbd>
      {showing && (
        <div className="gsearch-results" role="listbox">
          {busy && !groups && <div className="gsearch-note">Searching…</div>}
          {groups && groups.length === 0 && <div className="gsearch-note">Nothing matches “{q.trim()}”.</div>}
          {(groups || []).map((g) => (
            <div className="gsearch-group" key={g.kind}>
              <div className="gsearch-label">{g.label}</div>
              {g.items.map((item) => {
                index += 1;
                const i = index;
                return (
                  <button
                    type="button" key={`${g.kind}-${item.id}`} role="option" aria-selected={i === active}
                    className={`gsearch-item${i === active ? ' active' : ''}`}
                    onMouseEnter={() => setActive(i)} onClick={() => go(item)}
                  >
                    <span className="t">{item.title}</span>
                    {item.sub && <span className="s">{item.sub}</span>}
                  </button>
                );
              })}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
