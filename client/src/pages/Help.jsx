// Help & guides — the whole guide in one place: where to start for your role,
// how each page works, how to undo a mistake, and the words the system uses.
// The content lives in help.js; each page's "How this page works" opens its
// own entry from the same list, and links here to #<its id>.
import { Fragment, useEffect, useState } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { useAuth } from '../auth.jsx';
import { PageHeader, SearchBox, Badge, EmptyState, GuideBody, Rich, useUrlSearch } from '../components/ui.jsx';
import { ROLE_STARTS, GUIDES, SECTIONS, FIXES, GLOSSARY } from '../help.js';

export default function Help() {
  const { user, can } = useAuth();
  const { hash } = useLocation();
  const [searchParams] = useSearchParams();
  const [q, setQ] = useUrlSearch(searchParams);

  // Arriving from a page's guide (/help#expenses) lands on that entry.
  useEffect(() => {
    const el = hash && document.getElementById(decodeURIComponent(hash.slice(1)));
    if (el) el.scrollIntoView({ block: 'start' });
  }, [hash]);

  const needle = q.trim().toLowerCase();
  const matches = (...texts) => !needle || texts.flat().some((t) => String(t).toLowerCase().includes(needle));
  const guides = GUIDES.filter((g) => (!g.minRole || can(g.minRole)) && matches(g.title, g.summary, g.steps, g.rules));
  const fixes = FIXES.filter(([what, how]) => matches(what, how));
  const terms = GLOSSARY.filter(([term, meaning]) => matches(term, meaning));
  const nothing = needle && !guides.length && !fixes.length && !terms.length;

  return (
    <>
      <PageHeader
        title="Help & guides"
        sub="How the system works, in plain language. New here? Start with the card for your role."
        actions={<SearchBox value={q} onChange={setQ} placeholder="Search the guide…" />}
      />

      {!needle && (
        <>
          <div className="help-head"><h2>Start here</h2></div>
          <div className="help-roles">
            {ROLE_STARTS.map((r) => {
              const mine = r.role === user?.role;
              return (
                <div key={r.role} className={`card help-role${mine || r.role === 'everyone' ? ' mine' : ''}`}>
                  <div className="card-title">{r.title} {mine && <Badge kind="accent">you</Badge>}</div>
                  <div className="card-body">
                    {r.intro && <p className="guide-summary">{r.intro}</p>}
                    <ul className="guide-steps">
                      {r.steps.map((s, i) => <li key={i}><Rich text={s} /></li>)}
                    </ul>
                  </div>
                </div>
              );
            })}
          </div>
        </>
      )}

      {nothing && <div className="card"><EmptyState>Nothing in the guide matches “{q.trim()}”.</EmptyState></div>}

      {guides.length > 0 && (
        <>
          <div className="help-head"><h2>How each page works</h2></div>
          <nav className="help-toc" aria-label="Pages in this guide">
            {guides.map((g) => <a key={g.id} href={`#${g.id}`}>{g.title}</a>)}
            {fixes.length > 0 && <a href="#fixes">Fixing a mistake</a>}
            {terms.length > 0 && <a href="#glossary">Words you’ll see</a>}
          </nav>
          {SECTIONS.map((section) => {
            const inSection = guides.filter((g) => g.section === section);
            if (!inSection.length) return null;
            return (
              <Fragment key={section}>
                <div className="section-label">{section}</div>
                <div className="help-guides">
                  {inSection.map((g) => (
                    <div className="card help-guide" id={g.id} key={g.id}>
                      <div className="card-title">
                        {g.title}
                        <Link className="hint" to={g.path}>Open {g.title} →</Link>
                      </div>
                      <div className="card-body"><GuideBody guide={g} /></div>
                    </div>
                  ))}
                </div>
              </Fragment>
            );
          })}
        </>
      )}

      {fixes.length > 0 && (
        <>
          <div className="help-head" id="fixes"><h2>Fixing a mistake</h2></div>
          <div className="card">
            <div className="card-body">
              <p className="guide-summary">Mistakes are normal while learning. Nearly everything can be undone — here is how.</p>
              <dl className="help-dl">
                {fixes.map(([what, how]) => (
                  <Fragment key={what}><dt>{what}</dt><dd><Rich text={how} /></dd></Fragment>
                ))}
              </dl>
            </div>
          </div>
        </>
      )}

      {terms.length > 0 && (
        <>
          <div className="help-head" id="glossary"><h2>Words you’ll see</h2></div>
          <div className="card">
            <div className="card-body">
              <dl className="help-dl">
                {terms.map(([term, meaning]) => (
                  <Fragment key={term}><dt>{term}</dt><dd>{meaning}</dd></Fragment>
                ))}
              </dl>
            </div>
          </div>
        </>
      )}
    </>
  );
}
