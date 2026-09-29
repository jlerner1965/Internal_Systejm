// Marketing → Google Ads, connected (server/src/ads.js): the script in the
// Google Ads account that syncs each day, what the ads bring in per campaign,
// the search terms worth acting on, and the business reported back to Google
// so its bidding goes after buyers rather than form fills.
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { useLoad, Modal, Field, SelectInput, Badge, Icon } from './ui.jsx';
import { adsScript } from '../adsScript.js';
import { fmtCount, fmtDate, fmtMoney, fmtNum } from '../format.js';

const money = (n) => (n == null ? '—' : fmtMoney(n));
const hoursSince = (ts) => (Date.now() - new Date(`${String(ts).replace(' ', 'T')}Z`).getTime()) / 36e5;

export const MILESTONE_WORDS = { qualified: 'Qualified lead', sample_shipped: 'Sample shipped', quote_accepted: 'Quote accepted', customer_paid: 'Customer paid' };
const STATUS_BADGE = { pending: ['info', 'waiting'], sent: ['ok', 'sent'], skipped: ['muted', 'not sent'] };

/* ------------------------------------------------------------ connecting */

function ConnectAds({ status, onClose, onChanged }) {
  const setup = useLoad(() => api('/ads/setup'));
  const saved = Object.fromEntries(status.milestones.map((m) => [m.key, m.name]));
  const [names, setNames] = useState(saved);
  const [note, setNote] = useState(null);
  const [busy, setBusy] = useState(false);
  const script = setup.data ? adsScript({ url: `${window.location.origin}${setup.data.path}`, key: setup.data.key }) : '';
  const namesChanged = status.milestones.some((m) => (names[m.key] || '').trim() !== saved[m.key]);

  const copy = async (text, what) => {
    try {
      await navigator.clipboard.writeText(text);
      setNote({ ok: true, text: `${what} copied.` });
    } catch {
      setNote({ ok: false, text: 'Could not copy — select it and copy it instead.' });
    }
  };
  const act = async (fn) => {
    setNote(null);
    setBusy(true);
    try {
      setNote({ ok: true, text: await fn() });
    } catch (err) {
      setNote({ ok: false, text: err.message });
    }
    setBusy(false);
  };
  const saveNames = () => act(async () => {
    await api('/ads/conversion-names', { method: 'PUT', body: { names } });
    onChanged();
    return 'Names saved — the script uses them from its next run.';
  });
  const resend = () => {
    if (!window.confirm('Send everything reported in the last 30 days again, with the next run? Google counts each conversion once, so nothing is doubled.')) return;
    act(async () => {
      const { queued } = await api('/ads/conversions/resend', { method: 'POST' });
      onChanged();
      return queued ? `${queued} will go again with the next run.` : 'Nothing was sent in the last 30 days.';
    });
  };
  const rotate = () => {
    if (!window.confirm('Make a new key? The script in Google Ads stops working until it is pasted again with the new key.')) return;
    act(async () => {
      await api('/ads/setup/rotate', { method: 'POST' });
      setup.reload();
      return 'New key made — copy the script again and paste it over the old one in Google Ads.';
    });
  };

  return (
    <Modal size="lg" title="Connect Google Ads" onClose={onClose}>
      <ol className="ads-setup">
        <li>
          <h3>Paste the script</h3>
          <p>
            In Google Ads: <strong>Tools → Bulk actions → Scripts → + → New script</strong>. Delete what is there, paste
            this in and press <strong>Authorize</strong>. <strong>Preview</strong> checks the connection and changes
            nothing; then <strong>Save</strong>, and in the list of scripts set its <strong>Frequency</strong> to
            <strong> Daily</strong>. Put it in the ad account itself, not in a manager account above it.
          </p>
          <div className="ads-script-head">
            <button className="btn primary small" onClick={() => copy(script, 'Script')} disabled={!script}>Copy the script</button>
            <span className="dim">It carries its own key to this system — keep it out of email and chat.</span>
          </div>
          {setup.error && <div className="form-error">{setup.error}</div>}
          <textarea className="input ads-script" readOnly rows={12} value={script || 'Loading…'} onFocus={(e) => e.target.select()}
            aria-label="The Google Ads script" spellCheck={false} />
        </li>
        <li>
          <h3>What it sets up by itself</h3>
          <p>
            On its first real run the script makes a conversion action for each of these in the account, if there is
            not one by that name yet — an import of clicks, counted once, 90 days back — and turns
            <strong> auto-tagging</strong> on, which puts a click id on every ad click for the website to keep with the
            lead. It never changes or removes anything already there. To use conversion actions you already have,
            change a name here to match one of them:
          </p>
          <div className="ads-names">
            {status.milestones.map((m) => (
              <Field key={m.key} label={m.label} hint={m.hint}>
                <div className="ga-inline">
                  <input className="input" value={names[m.key] || ''} maxLength={100}
                    onChange={(e) => setNames((n) => ({ ...n, [m.key]: e.target.value }))} />
                  <button type="button" className="btn small ghost" onClick={() => copy(names[m.key] || '', 'Name')}>Copy</button>
                </div>
              </Field>
            ))}
          </div>
          {namesChanged && <button className="btn" onClick={saveNames} disabled={busy}>Save names</button>}
          <ul className="ads-tips">
            <li>Google takes some hours before a new conversion action takes uploads, so the first won business goes the day after.</li>
            <li>Quote accepted and Customer paid carry the amount of the quote or the invoice; the other two carry no value.</li>
          </ul>
        </li>
        <li>
          <h3>When you are ready: what Google bids for</h3>
          <p>
            The script makes them <strong>secondary</strong>: Google reports them, but they change nothing in the
            bidding until you say so. To let Google bid for the leads that turn into business, make Qualified lead
            primary — <strong>Goals → Conversions → Summary →</strong> the action <strong>→ Edit settings → Goal and
            action optimization → Primary</strong>. It happens often enough for Google to learn from; once customers
            come in every week, switch the primary to Customer paid.
          </p>
        </li>
      </ol>
      {note && <div className={note.ok ? 'form-ok' : 'form-error'}>{note.text}</div>}
      <details className="policy-note">
        <summary>When something is wrong</summary>
        <ul>
          <li>What Google made of each upload: <strong>Goals → Conversions → Uploads</strong>, a few hours after the script runs.</li>
          <li>
            <button className="link-btn" onClick={resend} disabled={busy}>Send the last 30 days again</button> — after a
            conversion action was missing or named differently. Google counts each conversion once, so nothing doubles.
          </li>
          <li>
            <button className="link-btn" onClick={rotate} disabled={busy}>Make a new key</button> — if the script was shared
            by mistake. The old script stops working until the new one is pasted in.
          </li>
        </ul>
      </details>
    </Modal>
  );
}

// What the script found in the account (ads.js accountChecks): each
// conversion action the uploads go to, and auto-tagging.
function AccountChecks({ checks }) {
  if (!checks) {
    return <p className="form-note ads-checks">Copy the script again (Script &amp; settings) and paste it over the old one: the new one also checks the conversion actions and auto-tagging.</p>;
  }
  const fine = checks.actions.every((a) => a.ok) && checks.auto_tagging !== false;
  return (
    <div className={`ads-checks${fine ? '' : ' problem'}`}>
      <span className="label">In Google Ads</span>
      {checks.actions.map((a) => (
        <span key={a.key} className={a.ok ? 'ok' : 'bad'} title={a.found ? `${a.type} · ${a.status}` : 'No conversion action by this name'}>
          <Icon name={a.ok ? 'check' : 'alert'} size={12} />{a.name}
          {!a.found ? (a.near ? ` — Google Ads has “${a.near}”; make the names match` : ' — missing') : !a.ok ? ' — not an enabled click import' : ''}
        </span>
      ))}
      <span className={checks.auto_tagging === false ? 'bad' : 'ok'}>
        <Icon name={checks.auto_tagging === false ? 'alert' : 'check'} size={12} />auto-tagging {checks.auto_tagging === false ? 'off' : 'on'}
      </span>
    </div>
  );
}

export function AdsConnection({ status, onChanged }) {
  const { can } = useAuth();
  const [open, setOpen] = useState(false);
  const last = status.last_run;
  const stale = last && hoursSince(last.ran_at) > 36;
  const c = status.conversions;
  return (
    <section className="card ads-connection">
      <div className="card-title">
        <span className="card-title-main">
          <Icon name="megaphone" size={15} />Google Ads
          <Badge kind={!status.connected ? 'muted' : stale ? 'warn' : 'ok'}>{!status.connected ? 'not connected' : stale ? 'the script has stopped' : 'syncs every day'}</Badge>
        </span>
      </div>
      <div className="card-body">
        {!status.connected ? (
          <>
            <p className="guide-summary">
              Connect the Google Ads account once and this page fills itself in every day — each campaign’s spend and clicks,
              the search terms, and which campaign and keyword every lead came from. It also tells Google which clicks became
              business — a lead that qualified, a sample shipped, a quote accepted, a customer who paid — so Google’s bidding
              goes after buyers, not form fills. No developer token or agency needed: a script pasted into Google Ads does it,
              and sets up the rest of the account by itself — about five minutes’ work.
            </p>
            {can('manager')
              ? <button className="btn primary" onClick={() => setOpen(true)}>Connect Google Ads</button>
              : <p className="form-note">A manager connects it.</p>}
          </>
        ) : (
          <div className="ads-conn">
            <div>
              <div className="label">Account</div>
              <strong>{status.account?.name || 'Google Ads'}</strong>
              {status.account?.id && <div className="dim">{status.account.id}</div>}
            </div>
            <div className={last.ok && !stale ? '' : 'late-text'}>
              <div className="label">Last sync</div>
              {fmtDate(last.ran_at)} — {last.ok ? last.message : `problems: ${last.message}`}
              {stale && <div>It has not run for over a day. In Google Ads, Tools → Bulk actions → Scripts shows why.</div>}
            </div>
            <div>
              <div className="label">Business told to Google</div>
              {fmtCount(c.sent)} sent · {fmtCount(c.pending)} waiting for the next run
              {c.skipped > 0 && <div className="dim">{fmtCount(c.skipped)} could not be sent — too old, or from an iPhone click</div>}
            </div>
            {can('manager') && <div className="ads-conn-actions"><button className="btn small" onClick={() => setOpen(true)}>Script &amp; settings</button></div>}
          </div>
        )}
        {status.connected && <AccountChecks checks={status.checks} />}
      </div>
      {open && <ConnectAds status={status} onClose={() => setOpen(false)} onChanged={onChanged} />}
    </section>
  );
}

/* -------------------------------------------------------- what they bring */

const PERIODS = [
  { value: 30, label: 'Last 30 days' },
  { value: 90, label: 'Last 90 days' },
  { value: 365, label: 'Last 12 months' },
];

function Tile({ label, value, note }) {
  return (
    <div className="stat">
      <div className="label">{label}</div>
      <div className="value">{value}</div>
      {note && <div className="sub">{note}</div>}
    </div>
  );
}

export function AdsReturns() {
  const [days, setDays] = useState(90);
  const r = useLoad(() => api(`/ads/returns?days=${days}`), [days]);
  const list = r.data?.campaigns || [];
  if (r.data && !list.length) return null; // nothing until an ad lead arrives or the script syncs
  const t = r.data?.total;
  return (
    <>
      <div className="locker-head">
        <h2>What the ads bring in</h2>
        <SelectInput value={days} onChange={(v) => setDays(Number(v))} options={PERIODS} aria-label="Period" style={{ width: 'auto' }} />
      </div>
      {r.error && <div className="banner error">{r.error}</div>}
      {t && (
        <div className="stat-grid">
          <Tile label="Spent" value={fmtMoney(t.cost)} note={`${fmtCount(t.clicks)} clicks`} />
          <Tile label="Leads from ads" value={fmtCount(t.leads)} note={t.cost_per_lead != null ? `${money(t.cost_per_lead)} a lead` : 'by the click they came from'} />
          <Tile label="Customers won" value={fmtCount(t.customers)}
            note={t.cost_per_customer != null ? `${money(t.cost_per_customer)} a customer` : `${fmtCount(t.quotes)} quotes accepted`} />
          <Tile label="Paid by them" value={fmtMoney(t.revenue)} note={t.roas != null ? `${fmtMoney(t.roas)} back for every $1` : 'invoices paid in full'} />
        </div>
      )}
      {r.data?.insights?.length > 0 && (
        <ul className="ads-insights">
          {r.data.insights.map((i) => <li key={i.text} className={i.kind}><Icon name={i.kind === 'warn' ? 'alert' : i.kind === 'ok' ? 'check' : 'help'} size={14} />{i.text}</li>)}
        </ul>
      )}
      {r.data && (
        <div className="card table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Campaign</th><th className="num">Spent</th><th className="num">Clicks</th><th className="num">Leads</th>
                <th className="num">Qualified</th><th className="num">Samples</th><th className="num">Quotes won</th>
                <th className="num">Customers</th><th className="num">Paid</th><th className="num">Per lead</th><th className="num">Per customer</th>
              </tr>
            </thead>
            <tbody>
              {list.map((c) => (
                <tr key={c.campaign_id || 'unknown'}>
                  <td style={{ maxWidth: 320 }}>
                    <div className={c.campaign_id ? 'strong' : 'dim'}>{c.campaign_name}</div>
                    {c.companies.length > 0 && (
                      <div className="cell-sub">
                        {c.companies.slice(0, 6).map((co, i) => (
                          <span key={co.id}>
                            {i > 0 && ', '}
                            <Link to={`/customers?open=${co.id}`} className={co.not_a_fit ? 'dim' : undefined}>{co.name}</Link>
                            {co.keyword && <> (“{co.keyword}”)</>}
                          </span>
                        ))}
                        {c.companies.length > 6 && ` and ${c.companies.length - 6} more`}
                      </div>
                    )}
                  </td>
                  <td className="num">{c.cost ? fmtMoney(c.cost) : '—'}</td>
                  <td className="num">{c.clicks ? fmtCount(c.clicks) : '—'}</td>
                  <td className="num strong">{fmtCount(c.leads)}</td>
                  <td className="num">{fmtCount(c.qualified)}</td>
                  <td className="num">{fmtCount(c.samples)}</td>
                  <td className="num">{fmtCount(c.quotes)}</td>
                  <td className="num strong">{fmtCount(c.customers)}</td>
                  <td className="num">{c.revenue ? fmtMoney(c.revenue) : '—'}</td>
                  <td className="num">{money(c.cost_per_lead)}</td>
                  <td className="num">{money(c.cost_per_customer)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

/* ------------------------------------------------------------ search terms */

function TermList({ rows, empty, show }) {
  if (!rows.length) return <p className="dim" style={{ margin: 0 }}>{empty}</p>;
  return (
    <ul className="locker-links">
      {rows.slice(0, 10).map((t) => (
        <li key={`${t.term}|${t.campaign_name}`}>
          <span>
            <strong>{t.term}</strong>
            <div className="cell-sub">{t.campaign_name}</div>
          </span>
          <span className="num nowrap">{show(t)}</span>
        </li>
      ))}
    </ul>
  );
}

export function AdsSearchTerms() {
  const r = useLoad(() => api('/ads/search-terms'));
  if (!r.data?.terms?.length) return null;
  return (
    <>
      <div className="locker-head">
        <h2>What people searched <span className="count">last 30 days</span></h2>
      </div>
      <div className="notify-grid">
        <section className="card">
          <div className="card-title">
            <span className="card-title-main"><Icon name="alert" size={15} />Spending with nothing to show</span>
            <span className="hint">5+ clicks, $10+, no conversions</span>
          </div>
          <div className="card-body">
            <TermList rows={r.data.wasted} empty="Nothing is wasting money." show={(t) => `${fmtCount(t.clicks)} clicks · ${fmtMoney(t.cost)}`} />
            {r.data.wasted.length > 0 && (
              <p className="form-note">
                If a term is not a buyer’s, add it in Google Ads as a negative keyword (<strong>Keywords → Negative keywords</strong>) and it stops costing money.
              </p>
            )}
          </div>
        </section>
        <section className="card">
          <div className="card-title">
            <span className="card-title-main"><Icon name="check" size={15} />Bringing business</span>
            <span className="hint">by conversions</span>
          </div>
          <div className="card-body">
            <TermList rows={r.data.winners} empty="No search term has converted yet." show={(t) => `${fmtNum(t.conversions)} conv. · ${fmtMoney(t.cost)}`} />
            {r.data.winners.length > 0 && (
              <p className="form-note">A term that converts and is not a keyword of its own yet is worth adding as one, as an exact match.</p>
            )}
          </div>
        </section>
      </div>
    </>
  );
}

/* ------------------------------------------------- what Google was told */

export function AdsConversions() {
  const r = useLoad(() => api('/ads/conversions'));
  const [all, setAll] = useState(false);
  if (!r.data?.length) return null;
  const rows = all ? r.data : r.data.slice(0, 8);
  return (
    <>
      <div className="locker-head">
        <h2>Business told to Google Ads <span className="count">{r.data.length}</span></h2>
      </div>
      <div className="card table-wrap">
        <table className="table">
          <thead>
            <tr><th>When</th><th>Company</th><th>What happened</th><th className="num">Value</th><th>To Google</th></tr>
          </thead>
          <tbody>
            {rows.map((c) => {
              const [kind, word] = STATUS_BADGE[c.status] || ['muted', c.status];
              return (
                <tr key={c.id}>
                  <td className="nowrap">{fmtDate(c.converted_at)}</td>
                  <td><Link to={`/customers?open=${c.customer_id}`}>{c.company}</Link></td>
                  <td>{MILESTONE_WORDS[c.milestone] || c.milestone}</td>
                  <td className="num">{c.value ? fmtMoney(c.value) : '—'}</td>
                  <td>
                    <Badge kind={kind} title={c.status === 'sent' ? `Uploaded ${fmtDate(c.sent_at)}` : c.note || 'Goes with the next daily run of the script'}>{word}</Badge>
                    {c.note && <div className="cell-sub">{c.note}</div>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {r.data.length > 8 && (
        <button className="btn small ghost" style={{ marginTop: 8 }} onClick={() => setAll((a) => !a)}>
          {all ? 'Show fewer' : `Show all ${r.data.length}`}
        </button>
      )}
      <div style={{ height: 16 }} />
    </>
  );
}
