import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../api.js';
import { fmtMoney, fmtDate, personName } from '../format.js';
import { Modal, Icon, Badge } from './ui.jsx';
import { readSheet } from './sheet.js';
import { IMPORT_KINDS, guessColumns, readRows, templateCsv } from './importKinds.js';

// Importing from Excel or CSV (James, 30 Sep 2026). Three steps in one window:
// choose a file; check which column is which and what each row will become
// (rows that cannot be imported say why, before anything is saved); import,
// a batch at a time. At the end every row of the file has an answer: added,
// already here (left as it was), or why it was not taken. Importing the same
// file again adds only what is new.

const SOURCE_WORDS = { website: 'Website form', sample_request: 'Sample request', trade_show: 'Trade show', referral: 'Referral', outreach: 'Outreach', ads: 'Google Ads', other: 'Other' };
const STAGE_WORDS = { prospect: 'Lead', sampling: 'Sampling', spec_approved: 'Spec approved', customer: 'Customer' };
const PREVIEW_ROWS = 50;
const colName = (header, i) => header[i] || `Column ${String.fromCharCode(65 + (i % 26))}${i >= 26 ? Math.floor(i / 26) : ''}`;

function shown(key, v, ctx) {
  if (v == null || v === '') return '';
  if (key === 'amount') return fmtMoney(v);
  if (key === 'date') return fmtDate(v);
  if (key === 'is_capital') return v ? 'Yes' : '';
  if (key === 'source') return SOURCE_WORDS[v] || v;
  if (key === 'stage') return STAGE_WORDS[v] || v;
  if (key === 'owner_id') return personName(ctx.people.find((p) => p.id === v)?.full_name || '');
  return String(v);
}

// A few words that say which row this is, for the results.
function labelOf(kind, row, cells) {
  const v = row.values;
  if (kind === 'budgets' && v.category) return `${v.category}${v.amount != null ? ` · ${fmtMoney(v.amount)}` : ''}`;
  if (kind === 'expenses' && v.vendor) return [v.date && fmtDate(v.date), v.vendor, v.amount != null && fmtMoney(v.amount)].filter(Boolean).join(' · ');
  if (kind === 'customers' && v.name) return v.name;
  return cells.filter((c) => String(c).trim()).slice(0, 3).join(' · ');
}

// Spend goes one year a batch (the numbers are per year); the rest in order.
function batchesOf(kind, rows, size) {
  const groups = kind === 'expenses'
    ? [...rows.reduce((m, r) => m.set(r.values.date.slice(0, 4), [...(m.get(r.values.date.slice(0, 4)) || []), r]), new Map()).values()]
    : [rows];
  const out = [];
  for (const g of groups) for (let i = 0; i < g.length; i += size) out.push(g.slice(i, i + size));
  return out;
}

export default function ImportDialog({ kind, site, onClose, onDone }) {
  const def = IMPORT_KINDS[kind];
  const [ctx, setCtx] = useState(null);
  const [file, setFile] = useState(null);
  const [map, setMap] = useState({});
  const [error, setError] = useState(null);
  const [reading, setReading] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [onlyProblems, setOnlyProblems] = useState(false);
  const [progress, setProgress] = useState(null);
  const [results, setResults] = useState(null);
  const [resultsShown, setResultsShown] = useState('not');
  const input = useRef(null);

  useEffect(() => {
    let live = true;
    Promise.all([api('/sites'), kind === 'customers' ? api('/customers/owners') : Promise.resolve([])])
      .then(([sites, people]) => live && setCtx({ sites, people }))
      .catch((err) => live && setError(err.message));
    return () => { live = false; };
  }, [kind]);

  const pick = async (f) => {
    if (!f) return;
    setError(null);
    setResults(null);
    setReading(true);
    try {
      if (f.size > 15 * 1024 * 1024) throw new Error('That file is over 15 MB. Save just the sheet with the rows to import, and choose that.');
      const read = await readSheet(f);
      setFile({ name: f.name, ...read });
      setMap(guessColumns(kind, read.header));
      setOnlyProblems(false);
    } catch (err) {
      setFile(null);
      setError(err?.message && !/^[A-Z][a-z]+Error\b/.test(err.message) ? err.message : 'That file could not be read. Open it in Excel and save it again as .xlsx or CSV.');
    } finally {
      setReading(false);
      if (input.current) input.current.value = '';
    }
  };

  const rows = useMemo(
    () => (file && ctx ? readRows(kind, file.rows, map, { ...ctx, site, rowNumber: (i) => file.lines[i] }) : []),
    [file, ctx, map, kind, site]
  );
  const ready = rows.filter((r) => !r.error);
  const problems = rows.filter((r) => r.error);
  const mapped = def.fields.filter((f) => map[f.key] != null);
  const missing = def.fields.filter((f) => f.required && map[f.key] == null);

  const setColumn = (key, value) => setMap((m) => {
    const next = { ...m };
    // One column, one field: choosing a column moves it here.
    for (const k of Object.keys(next)) if (next[k] === value) delete next[k];
    if (value === '') delete next[key];
    else next[key] = value;
    return next;
  });

  const runImport = async () => {
    const out = problems.map((r) => ({ line: r.line, status: 'error', message: r.error, label: labelOf(kind, r, file.rows[r.index] || []) }));
    const batches = batchesOf(kind, ready, def.batch);
    let done = 0;
    let stopped = null;
    setProgress({ done, total: ready.length });
    for (const b of batches) {
      const labelled = b.map((r) => ({ r, label: labelOf(kind, r, file.rows[r.index] || []) }));
      if (stopped) {
        for (const { r, label } of labelled) out.push({ line: r.line, status: 'error', message: 'Not sent: the import stopped at the error above', label });
        continue;
      }
      try {
        const res = await api(def.endpoint, { method: 'POST', body: { rows: b.map((r) => r.values), file: file.name } });
        labelled.forEach(({ r, label }, n) => out.push({ line: r.line, label, ...(res.results[n] || { status: 'error', message: 'No answer for this row' }) }));
      } catch (err) {
        stopped = err.message;
        for (const { r, label } of labelled) out.push({ line: r.line, status: 'error', message: `Not saved: ${err.message}`, label });
      }
      done += b.length;
      setProgress({ done, total: ready.length });
    }
    out.sort((a, b) => a.line - b.line);
    setProgress(null);
    setResults(out);
    setResultsShown(out.some((r) => r.status !== 'added') ? 'not' : 'all');
  };

  // ---- done ----
  if (results) {
    const added = results.filter((r) => r.status === 'added');
    const same = results.filter((r) => r.status === 'same');
    const not = results.filter((r) => r.status === 'error');
    const list = resultsShown === 'all' ? results : results.filter((r) => r.status !== 'added');
    return (
      <Modal title={def.title} onClose={() => onDone(added.length)} size="lg"
        footer={<button className="btn primary" onClick={() => onDone(added.length)}>Done</button>}>
        <div className="import-summary">
          <div className="import-count ok"><b>{added.length}</b> added</div>
          <div className="import-count"><b>{same.length}</b> already here, left as they were</div>
          <div className={`import-count ${not.length ? 'bad' : ''}`}><b>{not.length}</b> not taken</div>
        </div>
        <p className="import-note">From <b>{file.name}</b>. {not.length ? 'Fix the rows not taken in the file and import it again: rows already added are left as they are.' : 'Every row is in.'}</p>
        {results.length > 0 && (
          <>
            <div className="seg import-seg" role="group" aria-label="Which rows">
              <button type="button" className={resultsShown === 'not' ? 'active' : ''} aria-pressed={resultsShown === 'not'} onClick={() => setResultsShown('not')}>Not added ({same.length + not.length})</button>
              <button type="button" className={resultsShown === 'all' ? 'active' : ''} aria-pressed={resultsShown === 'all'} onClick={() => setResultsShown('all')}>Every row ({results.length})</button>
            </div>
            {list.length ? (
              <div className="table-wrap import-table">
                <table className="table">
                  <thead><tr><th className="num">Row</th><th>What</th><th>Result</th></tr></thead>
                  <tbody>
                    {list.map((r) => (
                      <tr key={r.line}>
                        <td className="num dim">{r.line}</td>
                        <td className="wrap">{r.label}</td>
                        <td className="wrap">
                          {r.status === 'added' && <Badge kind="ok">Added</Badge>}
                          {r.status === 'same' && <Badge kind="muted">Already here</Badge>}
                          {r.status === 'error' && <Badge kind="danger">Not taken</Badge>}
                          {r.message && <span className="import-why">{r.message}</span>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : <p className="import-note">Nothing here: every row was added.</p>}
          </>
        )}
      </Modal>
    );
  }

  // ---- importing ----
  if (progress) {
    return (
      <Modal title={def.title} onClose={() => {}} size="lg">
        <p className="import-note">Importing {progress.done} of {progress.total}… Keep this window open.</p>
        <div className="meter import-meter"><i style={{ width: `${progress.total ? (progress.done / progress.total) * 100 : 0}%` }} /></div>
        <div style={{ height: 16 }} />
      </Modal>
    );
  }

  const template = `data:text/csv;charset=utf-8,${encodeURIComponent(templateCsv(kind))}`;

  // ---- choose a file ----
  if (!file) {
    return (
      <Modal title={def.title} onClose={onClose} size="lg" footer={<button className="btn" onClick={onClose}>Cancel</button>}>
        <p className="import-note">{def.intro}</p>
        <label
          className={`import-drop ${dragging ? 'over' : ''}`}
          onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => { e.preventDefault(); setDragging(false); pick(e.dataTransfer.files?.[0]); }}
        >
          <Icon name="download" size={22} />
          <span className="t">{reading ? 'Reading the file…' : 'Choose an Excel or CSV file'}</span>
          <span className="s">or drop it here · .xlsx or .csv · the first row names the columns</span>
          <input ref={input} type="file" accept=".xlsx,.csv,.tsv,.txt,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv" onChange={(e) => pick(e.target.files?.[0])} disabled={reading || !ctx} />
        </label>
        {error && <div className="form-error">{error}</div>}
        <div className="import-fields">
          <span className="dim">Columns it reads:</span>{' '}
          {def.fields.map((f, i) => (
            <span key={f.key}>{i ? ', ' : ''}{f.label}{f.required ? <b title="Needed on every row"> *</b> : ''}</span>
          ))}
          . <a href={template} download={`${kind}-import-template.csv`}>Download a blank template</a> to fill in.
        </div>
        <div style={{ height: 12 }} />
      </Modal>
    );
  }

  // ---- check ----
  const preview = (onlyProblems ? problems : rows).slice(0, PREVIEW_ROWS);
  return (
    <Modal
      title={def.title}
      onClose={onClose}
      size="lg"
      footer={
        <>
          <button className="btn" onClick={onClose}>Cancel</button>
          <button className="btn primary" onClick={runImport} disabled={!ready.length || missing.length > 0}>
            {ready.length ? `Import ${ready.length} ${ready.length === 1 ? def.noun : def.nouns}` : 'Nothing to import'}
          </button>
        </>
      }
    >
      <div className="import-file">
        <Icon name="invoice" />
        <div>
          <div className="t">{file.name}</div>
          <div className="s">{file.sheet ? `Sheet “${file.sheet}” · ` : ''}{file.rows.length} row{file.rows.length === 1 ? '' : 's'}{file.more ? ' (only the first 5,000 are read)' : ''}</div>
        </div>
        <label className="btn small">
          Choose another file
          <input ref={input} type="file" hidden accept=".xlsx,.csv,.tsv,.txt" onChange={(e) => pick(e.target.files?.[0])} />
        </label>
      </div>
      {error && <div className="form-error">{error}</div>}

      <div className="section-label">Which column is which</div>
      <div className="import-map">
        {def.fields.map((f) => (
          <label key={f.key} className="import-map-row">
            <span>{f.label}{f.required && <b title="Needed on every row"> *</b>}</span>
            <select className="input" value={map[f.key] ?? ''} onChange={(e) => setColumn(f.key, e.target.value === '' ? '' : Number(e.target.value))}>
              <option value="">{f.required ? '— choose a column —' : '— not in the file —'}</option>
              {file.header.map((h, i) => <option key={i} value={i}>{colName(file.header, i)}</option>)}
            </select>
          </label>
        ))}
      </div>
      {missing.length > 0 && <div className="banner warn">Choose a column for {missing.map((f) => f.label).join(', ')}: every row needs it.</div>}

      <div className="section-label import-check-head">
        <span>What will be imported</span>
        <span className="import-tally">
          <Badge kind="ok">{ready.length} ready</Badge>
          {problems.length > 0 && (
            <button type="button" className={`link-btn ${onlyProblems ? 'on' : ''}`} onClick={() => setOnlyProblems((v) => !v)}>
              <Badge kind="danger">{problems.length} can’t be imported</Badge>
              <span>{onlyProblems ? 'show all' : 'show why'}</span>
            </button>
          )}
        </span>
      </div>
      <div className="table-wrap import-table">
        <table className="table">
          <thead>
            <tr>
              <th className="num">Row</th>
              {mapped.map((f) => <th key={f.key} className={f.key === 'amount' ? 'num' : ''}>{f.short || f.label}</th>)}
            </tr>
          </thead>
          <tbody>
            {preview.map((r) => (
              <Fragment key={r.line}>
                <tr className={r.error ? 'import-bad' : r.notes.length ? 'import-noted' : ''}>
                  <td className="num dim">{r.line}</td>
                  {mapped.map((f) => (
                    <td key={f.key} className={`${f.key === 'amount' ? 'num' : ''} ${f.wrap ? 'wrap' : ''}`}>
                      {f.key in r.raw ? <s className="dim" title="Cannot be read">{r.raw[f.key]}</s> : shown(f.key, r.values[f.key], ctx)}
                    </td>
                  ))}
                </tr>
                {(r.error || r.notes.length > 0) && (
                  <tr className={`import-reason ${r.error ? 'bad' : ''}`}>
                    <td />
                    <td colSpan={mapped.length}>{r.error ? `Not imported: ${r.error}` : r.notes.join('. ')}</td>
                  </tr>
                )}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>
      {(onlyProblems ? problems : rows).length > PREVIEW_ROWS && (
        <p className="import-note dim">The first {PREVIEW_ROWS} of {(onlyProblems ? problems : rows).length} are shown here.</p>
      )}
      <div style={{ height: 12 }} />
    </Modal>
  );
}
