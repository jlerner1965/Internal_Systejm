import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../api.js';
import { fmtMoney, fmtDate, personName } from '../format.js';
import { Modal, Icon, Badge } from './ui.jsx';
import { readSheet, MAX_ROWS } from './sheet.js';
import {
  IMPORT_KINDS, EXPENSE_CATEGORIES, LEAD_SOURCES, LEAVE_OUT, guessColumns, readRows, templateCsv, valuesToMatch, startingChoices, dateOrderOf, monthColumns,
} from './importKinds.js';

// Importing from Excel or CSV (James, 30 Sep 2026). In one window: choose a
// file; check which column is which, what each different value becomes and
// which way the dates go, and look through every row as it will be saved
// (rows that cannot be imported say why) before anything is saved; import, a
// batch at a time, with a way to stop. At the end every row of the file has
// an answer: added, changed (a budget), already here (left as it was), or why
// it was not taken. Importing the same file again adds only what is new.

const STAGE_WORDS = { prospect: 'Lead', sampling: 'Sampling', spec_approved: 'Spec approved', customer: 'Customer' };
const SOURCE_WORDS = Object.fromEntries(LEAD_SOURCES.map((s) => [s.value, s.label]));
const PAGE = 50;
const letters = (i) => {
  let n = i + 1;
  let s = '';
  while (n > 0) { const r = (n - 1) % 26; s = String.fromCharCode(65 + r) + s; n = Math.floor((n - 1) / 26); }
  return s;
};
const colName = (header, i) => (header[i] ? `${header[i]} (${letters(i)})` : `Column ${letters(i)}`);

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
  if (kind === 'budgets' && v.category) return `${v.category}${v.amount != null ? ` · ${fmtMoney(v.amount)}` : ''}${v.site_code ? ` · ${v.site_code}` : ''}`;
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

// A choice's value in a <select>, and back.
const asOption = (v) => (v === undefined ? '__choose' : String(v));
const fromOption = (options, s) => (s === '__choose' ? undefined : s === LEAVE_OUT ? LEAVE_OUT : options.find((o) => String(o.value) === s)?.value);

// A button that opens the file picker: reachable by keyboard, unlike a hidden input.
function FilePicker({ label, className, onPick, disabled, inputRef }) {
  return (
    <>
      <button type="button" className={className} onClick={() => inputRef.current?.click()} disabled={disabled}>{label}</button>
      <input ref={inputRef} type="file" hidden accept=".xlsx,.xlsm,.csv,.tsv,.txt,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"
        onChange={(e) => onPick(e.target.files?.[0])} />
    </>
  );
}

export default function ImportDialog({ kind, site, onClose, onDone }) {
  const def = IMPORT_KINDS[kind];
  const [ctx, setCtx] = useState(null);
  const [picked, setPicked] = useState(null); // the File, to read another sheet of
  const [file, setFile] = useState(null);
  const [map, setMap] = useState({});
  const [choices, setChoices] = useState({});
  const [dateOrder, setDateOrder] = useState('mdy');
  const [error, setError] = useState(null);
  const [reading, setReading] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [onlyProblems, setOnlyProblems] = useState(false);
  const [page, setPage] = useState(0);
  const [progress, setProgress] = useState(null);
  const [results, setResults] = useState(null);
  const [resultsShown, setResultsShown] = useState('not');
  const input = useRef(null);
  const stop = useRef(false);

  useEffect(() => {
    let live = true;
    Promise.all([api('/sites'), kind === 'customers' ? api('/customers/owners') : Promise.resolve([])])
      .then(([sites, people]) => live && setCtx({ sites, people }))
      .catch((err) => live && setError(err.message));
    return () => { live = false; };
  }, [kind]);

  // Leaving the page mid-import loses the rest of it: the browser asks first.
  useEffect(() => {
    if (!progress) return undefined;
    const warn = (e) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [progress]);

  const pick = async (f, sheet = null) => {
    if (!f || !ctx) return;
    setError(null);
    setResults(null);
    setReading(true);
    try {
      if (f.size > 15 * 1024 * 1024) throw new Error('That file is over 15 MB. Save just the sheet with the rows to import, and choose that.');
      const read = await readSheet(f, sheet);
      const cols = guessColumns(kind, read.header);
      setPicked(f);
      setFile({ name: f.name, ...read });
      setMap(cols);
      setChoices(startingChoices(valuesToMatch(kind, read.rows, cols, ctx)));
      const dates = def.fields.find((x) => x.date);
      setDateOrder(dates && cols[dates.key] != null ? dateOrderOf(read.rows.map((r) => r[cols[dates.key]])).order : 'mdy');
      setOnlyProblems(false);
      setPage(0);
    } catch (err) {
      setError(err?.message && !/^[A-Z][a-z]+Error\b/.test(err.message) ? err.message : 'That file could not be read. Open it in Excel and save it again as .xlsx or CSV.');
    } finally {
      setReading(false);
      if (input.current) input.current.value = '';
    }
  };

  const matchLists = useMemo(() => (file && ctx ? valuesToMatch(kind, file.rows, map, ctx) : []), [file, ctx, map, kind]);
  const dateField = def.fields.find((f) => f.date);
  const dateInfo = useMemo(
    () => (file && dateField && map[dateField.key] != null ? dateOrderOf(file.rows.map((r) => r[map[dateField.key]])) : null),
    [file, map, dateField]
  );
  const rows = useMemo(
    () => (file && ctx ? readRows(kind, file.rows, map, { ...ctx, site, dateOrder, choices, rowNumber: (i) => file.lines[i] }) : []),
    [file, ctx, map, kind, site, dateOrder, choices]
  );
  const ready = rows.filter((r) => !r.error);
  const problems = rows.filter((r) => r.error);
  const shownFields = def.fields.filter((f) => map[f.key] != null || f.always);
  const missing = def.fields.filter((f) => f.required && map[f.key] == null);
  const toChoose = matchLists.reduce((n, l) => n + l.values.filter((v) => choices[l.field.key]?.[v.key] === undefined).length, 0);
  const months = file && kind === 'budgets' ? monthColumns(file.header) : [];
  const hasSite = def.fields.some((f) => f.key === 'site_code');
  const target = site || 'CA-STK-01';
  const targetName = ctx?.sites.find((s) => s.code === target)?.name;

  const setColumn = (key, value) => {
    const next = { ...map };
    // One column, one field: choosing a column moves it here.
    for (const k of Object.keys(next)) if (next[k] === value) delete next[k];
    if (value === '') delete next[key];
    else next[key] = value;
    setMap(next);
    // Values in a newly chosen column start from their matches; ones already chosen stay.
    const fresh = startingChoices(valuesToMatch(kind, file.rows, next, ctx));
    setChoices((c) => Object.fromEntries(Object.entries(fresh).map(([f, vals]) => [f, { ...vals, ...Object.fromEntries(Object.entries(c[f] || {}).filter(([k]) => k in vals)) }])));
    if (dateField && key === dateField.key && value !== '') setDateOrder(dateOrderOf(file.rows.map((r) => r[value])).order);
    setPage(0);
  };
  const choose = (field, key, value) => setChoices((c) => ({ ...c, [field]: { ...c[field], [key]: value } }));

  const runImport = async () => {
    stop.current = false;
    const cellsOf = (r) => file.rows[r.index] || [];
    const out = problems.map((r) => ({ line: r.line, status: 'error', message: r.error, label: labelOf(kind, r, cellsOf(r)) }));
    const batches = batchesOf(kind, ready, def.batch);
    const added = [];
    let done = 0;
    let stopped = null;
    setProgress({ done, total: ready.length });
    for (const b of batches) {
      const labelled = b.map((r) => ({ r, label: labelOf(kind, r, cellsOf(r)) }));
      if (stopped || stop.current) {
        const why = stopped ? 'Not sent: the import stopped at the error above' : 'Not sent: you stopped the import';
        for (const { r, label } of labelled) out.push({ line: r.line, status: 'error', message: why, label });
        continue;
      }
      try {
        const res = await api(def.endpoint, { method: 'POST', body: { rows: b.map((r) => r.values), file: file.name } });
        labelled.forEach(({ r, label }, n) => {
          const got = res.results[n] || { status: 'error', message: 'No answer for this row' };
          if (got.status === 'added' && kind === 'expenses') added.push(got.message);
          out.push({ line: r.line, label, ...got });
        });
      } catch (err) {
        stopped = err.message;
        for (const { r, label } of labelled) out.push({ line: r.line, status: 'error', message: `Not saved: ${err.message}`, label });
      }
      done += b.length;
      setProgress({ done, total: ready.length });
    }
    // One word to whoever reviews spend, for the imported lines over the review figure.
    if (added.length) await api('/import/expenses/done', { method: 'POST', body: { numbers: added, file: file.name } }).catch(() => {});
    out.sort((a, b) => a.line - b.line);
    setProgress(null);
    setResults(out);
    setResultsShown(out.some((r) => r.status !== 'added' && r.status !== 'changed') ? 'not' : 'all');
  };

  // ---- done ----
  if (results) {
    const count = (s) => results.filter((r) => r.status === s).length;
    const [added, changed, same, not] = ['added', 'changed', 'same', 'error'].map(count);
    const list = resultsShown === 'all' ? results : results.filter((r) => r.status !== 'added' && r.status !== 'changed');
    return (
      <Modal title={def.title} onClose={() => onDone(added + changed)} size="lg"
        footer={<button className="btn primary" onClick={() => onDone(added + changed)}>Done</button>}>
        <div className="import-summary">
          <div className="import-count ok"><b>{added + changed}</b>{kind === 'budgets' ? `set (${added} new, ${changed} changed)` : 'added'}</div>
          <div className="import-count"><b>{same}</b> already here, left as they were</div>
          <div className={`import-count ${not ? 'bad' : ''}`}><b>{not}</b> not taken</div>
        </div>
        {file.more && <div className="banner warn">Only the first {MAX_ROWS.toLocaleString()} rows of the file were read. Import the rest from a second file.</div>}
        <p className="import-note">From <b>{file.name}</b>. {not ? 'Fix the rows not taken in the file and import it again: rows already in are left as they are.' : file.more ? '' : 'Every row is in.'}</p>
        <div className="seg import-seg" role="group" aria-label="Which rows">
          <button type="button" className={resultsShown === 'not' ? 'active' : ''} aria-pressed={resultsShown === 'not'} onClick={() => setResultsShown('not')}>Not added ({same + not})</button>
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
                      {r.status === 'changed' && <Badge kind="info">Changed</Badge>}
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
      </Modal>
    );
  }

  // ---- importing ----
  if (progress) {
    const pct = progress.total ? Math.round((progress.done / progress.total) * 100) : 0;
    const askStop = () => {
      if (window.confirm('Stop the import? What has been sent stays; the rest is not sent.')) stop.current = true;
    };
    return (
      <Modal title={def.title} onClose={askStop} size="lg" footer={<button className="btn" onClick={askStop}>Stop</button>}>
        <p className="import-note" aria-live="polite">Importing {progress.done} of {progress.total}… Keep this window open.</p>
        <div className="meter import-meter" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-label="Import progress">
          <i style={{ width: `${pct}%` }} />
        </div>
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
        <div
          className={`import-drop ${dragging ? 'over' : ''}`}
          onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => { e.preventDefault(); setDragging(false); if (ctx && !reading) pick(e.dataTransfer.files?.[0]); }}
        >
          <Icon name="upload" size={22} />
          <FilePicker label={reading ? 'Reading the file…' : 'Choose an Excel or CSV file'} className="btn primary" onPick={pick} disabled={reading || !ctx} inputRef={input} />
          <span className="s">or drop it here · .xlsx or .csv · the first row names the columns</span>
        </div>
        {error && <div className="form-error">{error}</div>}
        <div className="import-fields">
          <span className="dim">Columns it reads:</span>{' '}
          {def.fields.map((f, i) => (
            <span key={f.key}>{i ? ', ' : ''}{f.label}{f.required ? <b title="Needed on every row"> *</b> : ''}</span>
          ))}
          .{def.fields.some((f) => f.key === 'category') && <> The categories are {EXPENSE_CATEGORIES.join(', ')}.</>}{' '}
          <a href={template} download={`${kind}-import-template.csv`}>Download a template</a> to fill in.
        </div>
        <div style={{ height: 12 }} />
      </Modal>
    );
  }

  // ---- check ----
  const list = onlyProblems ? problems : rows;
  const pages = Math.max(1, Math.ceil(list.length / PAGE));
  const at = Math.min(page, pages - 1);
  const preview = list.slice(at * PAGE, at * PAGE + PAGE);
  return (
    <Modal
      title={def.title}
      onClose={onClose}
      size="lg"
      footer={
        <>
          <button className="btn" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={!ready.length || missing.length > 0}
            onClick={() => {
              if (toChoose > 0 && !window.confirm(`${toChoose} value${toChoose === 1 ? '' : 's'} under Match the values ${toChoose === 1 ? 'has' : 'have'} nothing chosen yet, and the rows with ${toChoose === 1 ? 'it' : 'them'} are not imported. Import the ${ready.length} ready now?`)) return;
              runImport();
            }}>
            {ready.length ? `Import ${ready.length} ${ready.length === 1 ? def.noun : def.nouns}` : 'Nothing to import'}
          </button>
        </>
      }
    >
      <div className="import-file">
        <Icon name="invoice" />
        <div>
          <div className="t">{file.name}</div>
          <div className="s">{file.rows.length} row{file.rows.length === 1 ? '' : 's'}{file.sheet && !(file.sheets?.length > 1) ? ` · sheet “${file.sheet}”` : ''}</div>
        </div>
        {file.sheets?.length > 1 && (
          <label className="import-sheet">
            <span className="dim">Sheet</span>
            <select className="input" value={file.sheet || ''} onChange={(e) => pick(picked, e.target.value)} disabled={reading}>
              {file.sheets.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
          </label>
        )}
        <FilePicker label="Choose another file" className="btn small" onPick={pick} disabled={reading} inputRef={input} />
      </div>
      {file.more && <div className="banner warn">The file has more than {MAX_ROWS.toLocaleString()} rows: only the first {MAX_ROWS.toLocaleString()} are read. Import the rest from a second file.</div>}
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
      {months.length >= 3 && (
        <div className="banner warn">The file has a column for each month ({months.slice(0, 3).join(', ')}…). A budget is one amount every month: under Amount a month, choose the column that holds it.</div>
      )}
      {hasSite && (
        <p className="import-note">
          {map.site_code != null ? 'Rows with no site go to' : 'Every row goes to'} <b>{target}</b>{targetName ? ` (${targetName})` : ''}.
          {map.site_code == null && ' To import to other sites, add a Site column.'}
        </p>
      )}
      {dateInfo && (dateInfo.ambiguous || dateInfo.conflict) && (
        <div className={`banner ${dateInfo.conflict ? 'error' : 'warn'}`}>
          {dateInfo.conflict
            ? 'The Date column has day-first and month-first dates both. Rows that do not fit the way chosen here are not imported: '
            : 'Dates like 03/04/2026 can be read two ways. They are read '}
          <select className="input inline-select" value={dateOrder} onChange={(e) => setDateOrder(e.target.value)} aria-label="How to read dates">
            <option value="mdy">month first (US): 03/04/2026 is 4 Mar 2026</option>
            <option value="dmy">day first: 03/04/2026 is 3 Apr 2026</option>
          </select>
        </div>
      )}

      {matchLists.some((l) => l.values.length) && (
        <>
          <div className="section-label import-check-head">
            <span>Match the values</span>
            {toChoose > 0 && <span className="import-tally"><Badge kind="danger">{toChoose} to choose</Badge></span>}
          </div>
          <p className="import-note">Each different value in the file and what it becomes. A value that is exactly a name here is filled in; the others start as shown, or wait for you to choose.</p>
          {matchLists.filter((l) => l.values.length).map(({ field, values }) => {
            const options = field.choice.options(ctx);
            return (
              <div key={field.key} className="import-values">
                <div className="import-values-head">{field.label}</div>
                {values.map((v) => {
                  const current = choices[field.key]?.[v.key];
                  return (
                    <label key={v.key} className={`import-value ${current === undefined ? 'todo' : ''}`}>
                      <span className="from">“{v.value}” <span className="dim">· {v.count} row{v.count === 1 ? '' : 's'}</span></span>
                      <Icon name="arrowRight" size={14} />
                      <select className="input" value={asOption(current)} onChange={(e) => choose(field.key, v.key, fromOption(options, e.target.value))}>
                        {current === undefined && <option value="__choose">— choose —</option>}
                        {options.map((o) => <option key={String(o.value)} value={String(o.value)}>{o.label}</option>)}
                        <option value={LEAVE_OUT}>Leave these rows out</option>
                      </select>
                    </label>
                  );
                })}
              </div>
            );
          })}
        </>
      )}

      <div className="section-label import-check-head">
        <span>What will be imported</span>
        <span className="import-tally">
          <Badge kind="ok">{ready.length} ready</Badge>
          {problems.length > 0 && (
            <button type="button" className={`link-btn ${onlyProblems ? 'on' : ''}`} onClick={() => { setOnlyProblems((v) => !v); setPage(0); }}>
              <Badge kind="danger">{problems.length} can’t be imported</Badge>
              <span>{onlyProblems ? 'show every row' : 'show only those'}</span>
            </button>
          )}
        </span>
      </div>
      <div className="table-wrap import-table">
        <table className="table">
          <thead>
            <tr>
              <th className="num">Row</th>
              {shownFields.map((f) => <th key={f.key} className={f.key === 'amount' ? 'num' : ''}>{f.short || f.label}</th>)}
            </tr>
          </thead>
          <tbody>
            {preview.map((r) => (
              <Fragment key={r.line}>
                <tr className={r.error ? 'import-bad' : r.notes.length ? 'import-noted' : ''}>
                  <td className="num dim">{r.line}</td>
                  {shownFields.map((f) => (
                    <td key={f.key} className={`${f.key === 'amount' ? 'num' : ''} ${f.wrap ? 'wrap' : ''}`}>
                      {f.key in r.raw ? <s className="dim" title="Cannot be read">{r.raw[f.key]}</s> : shown(f.key, r.values[f.key], ctx)}
                    </td>
                  ))}
                </tr>
                {(r.error || r.notes.length > 0) && (
                  <tr className={`import-reason ${r.error ? 'bad' : ''}`}>
                    <td />
                    <td colSpan={shownFields.length}>{r.error ? `Not imported: ${r.error}` : r.notes.join('. ')}</td>
                  </tr>
                )}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>
      {pages > 1 && (
        <div className="import-pages">
          <button type="button" className="btn small" onClick={() => setPage(at - 1)} disabled={at === 0}>Previous</button>
          <span className="dim">Rows {at * PAGE + 1}–{Math.min(list.length, at * PAGE + PAGE)} of {list.length}</span>
          <button type="button" className="btn small" onClick={() => setPage(at + 1)} disabled={at >= pages - 1}>Next</button>
        </div>
      )}
      <div style={{ height: 12 }} />
    </Modal>
  );
}
