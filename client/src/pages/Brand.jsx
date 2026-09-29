// Settings → Brand.
//
// Shows the active brand_config: what every generated document will look like.
// Read-mostly by design — editing is restricted to the top approval tier
// (spec §7), and a save writes a NEW version rather than overwriting, so
// documents keep pointing at the version they were generated under.
import { useState } from 'react';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { useLoad, PageHeader, Modal, Field, Badge, EmptyState } from '../components/ui.jsx';
import { fmtDate, personName } from '../format.js';
import { resetSalesUnitCache } from '../units.js';

// The rules from spec §2.1 that the primitives enforce. Worth stating on the
// page, because the swatches on their own invite misuse.
const ROLE_NOTES = {
  ink: 'Primary. Header bands, headings, logo grounds, table header fills',
  abyss: 'Deepest ground. Footer bands, cover slides',
  tide: 'Secondary text, sub-headings',
  shore: 'Captions, hairline rules, table borders, disclaimers',
  sand: 'Muted fills, section rules, callout grounds',
  bone: 'Page ground for print and covers',
  paper: 'Body ground for data-dense pages',
  aqua: 'Controlled accent — links, data highlights, a single figure',
  leaf: 'Controlled accent — agricultural / soil context only',
};
const ACCENTS = ['aqua', 'leaf'];
const DARK = ['ink', 'abyss', 'tide', 'leaf'];

// "How to pay" on every invoice (WP-11). The first three are what an invoice
// cannot be issued without; the rest print when set.
const PAYMENT_FIELDS = [
  ['bank', 'Bank name', 'For bank transfers'],
  ['routing', 'Routing number', ''],
  ['account', 'Account number', ''],
  ['chequePayee', 'Cheque payable to', 'Blank prints the legal name'],
  ['remitTo', 'Remit-to address', 'One line per address line. Blank prints the company address', 'multiline'],
  ['terms', 'Default payment terms', 'Offered on new quotes, e.g. Net 30 from invoice date'],
  ['taxNote', 'Tax note', 'Optional. Printed under the invoice lines, e.g. the export exemption'],
  ['invoiceFooter', 'Invoice footer', 'Optional. Printed under How to pay'],
];
const UNIT_CHOICES = [
  ['metric', 'Metric ton — t = 2,204.6 lb (today’s maths)'],
  ['short', 'Short ton — 2,000 lb'],
];
// The same test as the server's: the three bank fields, empty or a placeholder.
const paymentGaps = (p) => PAYMENT_FIELDS.slice(0, 3)
  .filter(([k]) => !String(p?.[k] || '').trim() || /^\[.*\]$/.test(String(p[k]).trim()))
  .map(([, label]) => label.toLowerCase());

function Swatch({ token, hex }) {
  return (
    <div className="swatch">
      <div className="swatch-chip" style={{ background: hex, color: DARK.includes(token) ? '#F7F4ED' : '#0E3540' }}>
        {ACCENTS.includes(token) && <span className="swatch-accent">accent</span>}
      </div>
      <div className="swatch-meta">
        <code>{token}</code>
        <span className="mono">{String(hex).toUpperCase()}</span>
        <span className="muted small">{ROLE_NOTES[token] || ''}</span>
      </div>
    </div>
  );
}

function EditBrand({ active, onClose, onSaved }) {
  // Only what the screen may change. Page geometry and the logo cap are code
  // decisions and are not offered.
  const [colors, setColors] = useState({ ...active.colors });
  const [company, setCompany] = useState({ ...active.company });
  const [footer, setFooter] = useState(active.legalFooter);
  const [footerInternal, setFooterInternal] = useState(active.legalFooterInternal);
  const [payment, setPayment] = useState({ ...(active.payment || {}) });
  const [salesUnit, setSalesUnit] = useState(active.units?.sales || 'metric');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const saved = await api('/brand', {
        method: 'POST',
        body: { colors, company, legalFooter: footer, legalFooterInternal: footerInternal, payment, units: { sales: salesUnit } },
      });
      resetSalesUnitCache(); // other pages read the unit once per load
      onSaved(saved);
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  return (
    <Modal
      title={`Edit brand — saves as version ${active.version + 1}`}
      onClose={onClose}
      size="lg"
      footer={
        <>
          <button className="btn" onClick={onClose} disabled={busy}>Cancel</button>
          <button className="btn primary" onClick={submit} disabled={busy}>
            {busy ? 'Saving…' : `Save as version ${active.version + 1}`}
          </button>
        </>
      }
    >
      {error && <div className="banner error">{error}</div>}
      <p className="muted small">
        This writes a new version and makes it active. Version {active.version} is kept, and every
        document already issued under it keeps rendering with it.
      </p>

      <div className="section-label">Palette</div>
      <div className="form-grid">
        {Object.entries(colors).map(([token, hex]) => (
          <Field key={token} label={token} hint={ROLE_NOTES[token]}>
            <div className="color-row">
              <input
                type="color" className="color-input" value={hex}
                onChange={(e) => setColors((c) => ({ ...c, [token]: e.target.value.toUpperCase() }))}
              />
              <input
                className="input mono" value={hex}
                onChange={(e) => setColors((c) => ({ ...c, [token]: e.target.value }))}
              />
            </div>
          </Field>
        ))}
      </div>

      <div className="section-label">Company block</div>
      <div className="form-grid">
        {['legalName', 'displayName', 'phone', 'email', 'web', 'siteCode'].map((k) => (
          <Field key={k} label={k.replace(/([A-Z])/g, ' $1').replace(/^./, (m) => m.toUpperCase())}>
            <input className="input" value={company[k] ?? ''} onChange={(e) => setCompany((c) => ({ ...c, [k]: e.target.value }))} />
          </Field>
        ))}
      </div>

      <div className="section-label">How to pay</div>
      <p className="muted small">
        Printed on every invoice. An invoice cannot be issued until the bank name, routing number and
        account number are here.
      </p>
      <div className="form-grid">
        {PAYMENT_FIELDS.map(([k, label, hint, kind]) => (
          <Field key={k} label={label} hint={hint || undefined}>
            {kind === 'multiline'
              ? <textarea className="input" rows={3} value={payment[k] ?? ''} onChange={(e) => setPayment((p) => ({ ...p, [k]: e.target.value }))} />
              : <input className="input" value={payment[k] ?? ''} onChange={(e) => setPayment((p) => ({ ...p, [k]: e.target.value }))} />}
          </Field>
        ))}
      </div>

      <div className="section-label">Units</div>
      <Field label="We sell by the" hint="How pounds turn into tons on Samples and in the QuickBooks export, and what documents print under the lines">
        <select className="input" value={salesUnit} onChange={(e) => setSalesUnit(e.target.value)}>
          {UNIT_CHOICES.map(([k, label]) => <option key={k} value={k}>{label}</option>)}
        </select>
      </Field>

      <div className="section-label">Legal footers</div>
      <Field label="Customer-facing" hint="Appears at the foot of every issued document">
        <input className="input" value={footer} onChange={(e) => setFooter(e.target.value)} />
      </Field>
      <Field label="Internal" hint="For documents that must not leave the company">
        <input className="input" value={footerInternal} onChange={(e) => setFooterInternal(e.target.value)} />
      </Field>
    </Modal>
  );
}

export default function Brand() {
  const { can } = useAuth();
  const { data, error, reload } = useLoad(() => api('/brand'));
  const [editing, setEditing] = useState(false);

  if (error) return <><PageHeader title="Brand" /><div className="banner error">{error}</div></>;
  if (!data) return <PageHeader title="Brand" sub="Loading…" />;

  const b = data.active;
  const addr = b.company.address || {};
  const pay = b.payment || {};
  const gaps = paymentGaps(pay);
  const unit = b.units || {};

  return (
    <>
      <PageHeader
        title="Brand"
        sub={`Version ${b.version}, effective ${fmtDate(b.effectiveFrom)} — what every generated document uses`}
        actions={can('admin') && <button className="btn primary" onClick={() => setEditing(true)}>Edit brand</button>}
      />

      {b.source === 'defaults' && (
        <div className="banner error">
          No brand version is stored — documents are rendering from the built-in defaults.
        </div>
      )}

      <div className="card pad">
        <div className="section-label">Palette</div>
        <p className="muted small">
          <code>aqua</code> and <code>leaf</code> are controlled accents: never a page ground, never
          more than a rule, badge or single figure, never adjacent, one per page. Body copy is{' '}
          <code>ink</code> on <code>bone</code>/<code>paper</code>.
        </p>
        <div className="swatches">
          {Object.entries(b.colors).map(([token, hex]) => <Swatch key={token} token={token} hex={hex} />)}
        </div>
      </div>

      <div className="card pad">
        <div className="section-label">Type</div>
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Role</th><th>Face</th><th>PDF fallback</th><th>Office fallback</th><th className="num">Size</th></tr></thead>
            <tbody>
              {Object.entries(b.type).map(([role, t]) => (
                <tr key={role}>
                  <td className="strong">{role}</td>
                  <td>{t.family}</td>
                  <td className="dim">{t.fallback}</td>
                  <td className="dim">{t.officeFallback}</td>
                  <td className="num">{t.size ? `${t.size} pt` : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="muted small">
          Geist and Source Serif 4 ship with the app, so documents render in them; the PDF fallback is
          only what renders if a font file cannot be loaded. The Office fallback is what a recipient's
          machine supplies for .docx and .pptx.
        </p>
      </div>

      <div className="card pad">
        <div className="section-label">Logo</div>
        {/* The mark has a white outline and a pale photographic fill, so it is
            illegible on bone or paper. Showing it on ink is the honest preview. */}
        <div className="logo-preview" style={{ background: b.colors.ink }}>
          <img src={b.logo.full} alt="AragoCor Minerals" style={{ width: `${b.logo.maxWidthIn}in`, maxWidth: '100%' }} />
        </div>
        <table className="table">
          <tbody>
            <tr><td>Maximum width</td><td className="strong">{b.logo.maxWidthIn} in</td>
              <td className="dim">{b.logo.intrinsic?.w}×{b.logo.intrinsic?.h} px — it stair-steps above this. Anything larger uses the wordmark lockup.</td></tr>
            <tr><td>Minimum width</td><td className="strong">{b.logo.minWidthIn} in</td>
              <td className="dim">Below this, drop to the globe mark — the "minerals" line breaks up first.</td></tr>
            <tr><td>Dark ground</td><td><Badge kind={b.logo.requiresDarkGround ? 'danger' : 'muted'}>{b.logo.requiresDarkGround ? 'required' : 'not required'}</Badge></td>
              <td className="dim">White outline and pale sky fill — it disappears on bone or paper, so every document header is a filled band.</td></tr>
            <tr><td>Flat knockout</td><td>{b.logo.knockout ? <Badge kind="muted">set</Badge> : <Badge kind="danger">not supplied</Badge>}</td>
              <td className="dim">Single-color print, fax/scan, watermarks.</td></tr>
            <tr><td>Globe mark</td><td>{b.logo.markOnly ? <Badge kind="muted">set</Badge> : <Badge kind="danger">not supplied</Badge>}</td>
              <td className="dim">Favicon, slide corners, page-2+ headers.</td></tr>
          </tbody>
        </table>
      </div>

      <div className="card pad">
        <div className="section-label">Company block</div>
        <div className="doc-meta">
          <div><span className="muted">Legal name</span><strong>{b.company.legalName}</strong></div>
          <div><span className="muted">Trading as</span><strong>{b.company.displayName}</strong></div>
          <div><span className="muted">Site code</span><strong>{b.company.siteCode}</strong></div>
          <div><span className="muted">Phone</span><strong>{b.company.phone}</strong></div>
          <div><span className="muted">Email</span><strong>{b.company.email}</strong></div>
          <div><span className="muted">Web</span><strong>{b.company.web}</strong></div>
        </div>
        <p className="muted small" style={{ marginTop: 10 }}>
          {[addr.line1, addr.line2, `${addr.city ?? ''}, ${addr.state ?? ''} ${addr.postal ?? ''}`, addr.country]
            .filter(Boolean).join(' · ')}
        </p>
      </div>

      <div className="card pad">
        <div className="section-label">How to pay</div>
        {gaps.length > 0 ? (
          <div className="banner error">
            Not filled in yet ({gaps.join(', ')}): invoices print these details, so no invoice can be
            issued until an executive adds them with Edit brand.
          </div>
        ) : (
          <p className="muted small">Printed on every invoice.</p>
        )}
        <div className="doc-meta">
          {PAYMENT_FIELDS.map(([k, label]) => (
            <div key={k}>
              <span className="muted">{label}</span>
              <strong style={{ whiteSpace: 'pre-line' }}>{String(pay[k] || '').trim() || '—'}</strong>
            </div>
          ))}
        </div>
      </div>

      <div className="card pad">
        <div className="section-label">Units</div>
        <div className="doc-meta">
          <div>
            <span className="muted">We sell by the</span>
            <strong>{unit.name || 'metric ton'}</strong>
            <span className="muted small"> — {unit.note || 't = metric ton (2,204.6 lb)'}; a sample’s pounds convert at {unit.lbPerTon ? unit.lbPerTon.toLocaleString('en-US') : '2,204.62'} lb a ton</span>
          </div>
        </div>
      </div>

      <div className="card pad">
        <div className="section-label">Legal footers</div>
        <p className="muted small">Customer-facing</p>
        <p className="footer-sample">{b.legalFooter}</p>
        <p className="muted small" style={{ marginTop: 10 }}>Internal</p>
        <p className="footer-sample">{b.legalFooterInternal}</p>
        <p className="muted small" style={{ marginTop: 10 }}>
          Both are drafts awaiting approval. No customer-facing legal or
          payment-terms copy has been written.
        </p>
      </div>

      <div className="card table-wrap">
        <table className="table">
          <thead>
            <tr><th>Version</th><th>Effective</th><th>Changed by</th><th>When</th>
              <th className="num">Documents</th><th /></tr>
          </thead>
          <tbody>
            {data.versions.map((v) => (
              <tr key={v.version}>
                <td className="strong">v{v.version} {v.is_active ? <Badge kind="ok">active</Badge> : null}</td>
                <td className="dim nowrap">{fmtDate(v.effective_from)}</td>
                <td>{personName(v.updated_by_name) || <span className="muted">seed</span>}</td>
                <td className="dim">{v.updated_at ? fmtDate(v.updated_at) : '—'}</td>
                {/* A version with documents behind it can never be tidied away. */}
                <td className="num">{v.documents}</td>
                <td className="row-actions">
                  {can('admin') && !v.is_active && (
                    <button
                      className="btn small"
                      onClick={async () => {
                        if (!window.confirm(`Make version ${v.version}'s values active again? They are saved as a new version; documents already issued keep theirs.`)) return;
                        try {
                          await api(`/brand/versions/${v.version}/restore`, { method: 'POST' });
                          resetSalesUnitCache(); // the restored version may sell by the other ton
                          reload();
                        } catch (err) {
                          window.alert(`Could not restore it: ${err.message}`);
                        }
                      }}
                      title="Make these values active again as a new version"
                    >
                      Restore
                    </button>
                  )}
                </td>
              </tr>
            ))}
            {data.versions.length === 0 && <tr><td colSpan={6}><EmptyState>No brand versions stored.</EmptyState></td></tr>}
          </tbody>
        </table>
      </div>

      {editing && (
        <EditBrand active={b} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); reload(); }} />
      )}
    </>
  );
}
