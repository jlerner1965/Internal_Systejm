import { useLayoutEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { useLoad, PageHeader, Badge, StatusBadge, Icon, RENEWAL_ALERTS, renewalText } from '../components/ui.jsx';
import NeedsYou from '../components/NeedsYou.jsx';
import { fmtNum, fmtQty, fmtMoneyCompact, fmtDate, monthLabel, todayISO } from '../format.js';

// Brand teal stepped into the chart-legal lightness/chroma band (validated).
const BAR = '#0e87a8';
const BAR_HOVER = '#2b9bb8';

function niceStep(rough) {
  const pow = 10 ** Math.floor(Math.log10(rough || 1));
  for (const m of [1, 2, 2.5, 5, 10]) {
    if (m * pow >= rough) return m * pow;
  }
  return 10 * pow;
}

// Single-series column chart: ≤24px bars, 4px rounded data-end, square baseline,
// hairline gridlines, per-bar hover tooltip, direct label on the current month only.
function ProductionChart({ data }) {
  const wrapRef = useRef(null);
  const [width, setWidth] = useState(560);
  const [hover, setHover] = useState(null);

  useLayoutEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => setWidth(entries[0].contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const height = 218;
  const pad = { top: 18, right: 10, bottom: 26, left: 44 };
  const plotW = Math.max(width - pad.left - pad.right, 60);
  const plotH = height - pad.top - pad.bottom;
  const max = Math.max(...data.map((d) => d.quantity), 1);
  const step = niceStep(max / 4);
  const yMax = step * 4;
  const ticks = [0, 1, 2, 3, 4].map((i) => i * step);
  const band = plotW / data.length;
  const barW = Math.min(24, band * 0.55);
  const y = (v) => pad.top + plotH - (v / yMax) * plotH;

  const barPath = (cx, v) => {
    const x0 = cx - barW / 2;
    const yTop = y(v);
    const base = pad.top + plotH;
    const r = Math.min(4, barW / 2, Math.max(base - yTop, 0));
    if (base - yTop < 0.5) return '';
    return `M ${x0} ${base} L ${x0} ${yTop + r} Q ${x0} ${yTop} ${x0 + r} ${yTop} L ${x0 + barW - r} ${yTop} Q ${x0 + barW} ${yTop} ${x0 + barW} ${yTop + r} L ${x0 + barW} ${base} Z`;
  };

  const current = data[data.length - 1];
  const previous = data[data.length - 2];
  const running = current.month === todayISO().slice(0, 7);

  return (
    <div className="chart-wrap" ref={wrapRef}>
      <div className="chart-headline">
        <span className="big">{fmtQty(current.quantity)}</span>
        <span className="note">
          {running ? 'so far in' : 'in'} {monthLabel(current.month)}
          {previous && ` · ${fmtQty(previous.quantity)} in ${monthLabel(previous.month)}`}
        </span>
      </div>
      <svg width={width} height={height} role="img" aria-label="Production by month, tonnes">
        {ticks.map((t) => (
          <g key={t}>
            <line x1={pad.left} x2={width - pad.right} y1={y(t)} y2={y(t)} stroke={t === 0 ? 'var(--border-strong)' : 'var(--border)'} strokeWidth="1" />
            <text x={pad.left - 8} y={y(t) + 3.5} textAnchor="end" fontSize="11" fill="var(--ink-3)" style={{ fontVariantNumeric: 'tabular-nums' }}>
              {t >= 1000 ? `${fmtNum(t / 1000)}k` : fmtNum(t)}
            </text>
          </g>
        ))}
        {data.map((d, i) => {
          const cx = pad.left + band * i + band / 2;
          const isLast = i === data.length - 1;
          return (
            <g key={d.month}>
              <path d={barPath(cx, d.quantity)} fill={hover === i ? BAR_HOVER : BAR} />
              {isLast && d.quantity > 0 && (
                <text x={cx} y={y(d.quantity) - 6} textAnchor="middle" fontSize="11.5" fontWeight="650" fill="var(--ink)" style={{ fontVariantNumeric: 'tabular-nums' }}>
                  {fmtNum(d.quantity)}
                </text>
              )}
              <text x={cx} y={height - 8} textAnchor="middle" fontSize="11" fill="var(--ink-2)">
                {monthLabel(d.month)}
              </text>
              <rect
                x={pad.left + band * i} y={pad.top} width={band} height={plotH} fill="transparent"
                tabIndex={0} aria-label={`${monthLabel(d.month)}: ${fmtQty(d.quantity)}`}
                onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}
                onFocus={() => setHover(i)} onBlur={() => setHover(null)}
              />
            </g>
          );
        })}
      </svg>
      {hover !== null && (
        <div className="chart-tip" style={{ left: pad.left + band * hover + band / 2, top: y(data[hover].quantity) }}>
          <div className="v">{fmtQty(data[hover].quantity)}</div>
          <div className="l">{monthLabel(data[hover].month)} production</div>
        </div>
      )}
    </div>
  );
}

// Sample funnel: three ordered stages of one cohort, so a single-hue teal
// ramp light→dark (monotone lightness; adjacent steps ΔE ≥ 17 under all CVD
// types, validated). The middle step is the house chart teal.
const FUNNEL_STAGES = [
  { key: 'requested', label: 'Requested', color: '#7cc3d3' },
  { key: 'shipped', label: 'Shipped', color: '#0e87a8' },
  { key: 'converted', label: 'Converted', color: '#053948' },
];

// Grouped 3-bar cohort funnel per month, in the house chart idiom: hairline
// grid, 4px rounded data-ends, band-wide hover tooltip, direct labels on the
// latest month only, legend above (three series).
function FunnelChart({ data }) {
  const wrapRef = useRef(null);
  const [width, setWidth] = useState(560);
  const [hover, setHover] = useState(null);

  useLayoutEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => setWidth(entries[0].contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  if (data.every((d) => d.requested === 0)) {
    return <div className="empty">No samples requested in the last 6 months.</div>;
  }

  const height = 196;
  const pad = { top: 18, right: 10, bottom: 26, left: 34 };
  const plotW = Math.max(width - pad.left - pad.right, 60);
  const plotH = height - pad.top - pad.bottom;
  const max = Math.max(...data.map((d) => d.requested), 1);
  const step = niceStep(max / 4);
  const yMax = step * 4;
  const ticks = [0, 1, 2, 3, 4].map((i) => i * step);
  const band = plotW / data.length;
  const barW = Math.max(6, Math.min(12, band * 0.16));
  const groupW = barW * 3 + 4; // 2px surface gap between adjacent bars
  const y = (v) => pad.top + plotH - (v / yMax) * plotH;

  const roundedBar = (x0, v) => {
    const yTop = y(v);
    const base = pad.top + plotH;
    const r = Math.min(4, barW / 2, Math.max(base - yTop, 0));
    if (base - yTop < 0.5) return '';
    return `M ${x0} ${base} L ${x0} ${yTop + r} Q ${x0} ${yTop} ${x0 + r} ${yTop} L ${x0 + barW - r} ${yTop} Q ${x0 + barW} ${yTop} ${x0 + barW} ${yTop + r} L ${x0 + barW} ${base} Z`;
  };

  const pct = (d) => (d.requested > 0 ? Math.round((d.converted / d.requested) * 100) : null);
  const requested = data.reduce((n, d) => n + d.requested, 0);
  const converted = data.reduce((n, d) => n + d.converted, 0);

  return (
    <div className="chart-wrap" ref={wrapRef}>
      <div className="chart-headline">
        <span className="big">{converted} of {requested}</span>
        <span className="note">samples requested in the last six months turned into a trial order</span>
      </div>
      <div style={{ display: 'flex', gap: 14, fontSize: 11.5, color: 'var(--ink-2)', marginBottom: 2 }}>
        {FUNNEL_STAGES.map((s) => (
          <span key={s.key} style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
            <i style={{ width: 10, height: 10, borderRadius: 2, background: s.color, display: 'inline-block' }} />
            {s.label}
          </span>
        ))}
      </div>
      <svg width={width} height={height} role="img" aria-label="Sample conversion funnel by month requested">
        {ticks.map((t) => (
          <g key={t}>
            <line x1={pad.left} x2={width - pad.right} y1={y(t)} y2={y(t)} stroke={t === 0 ? 'var(--border-strong)' : 'var(--border)'} strokeWidth="1" />
            <text x={pad.left - 8} y={y(t) + 3.5} textAnchor="end" fontSize="11" fill="var(--ink-3)" style={{ fontVariantNumeric: 'tabular-nums' }}>
              {fmtNum(t)}
            </text>
          </g>
        ))}
        {data.map((d, i) => {
          const cx = pad.left + band * i + band / 2;
          const x0 = cx - groupW / 2;
          const isLast = i === data.length - 1;
          return (
            <g key={d.month}>
              {FUNNEL_STAGES.map((s, si) => (
                <path key={s.key} d={roundedBar(x0 + si * (barW + 2), d[s.key])} fill={s.color} opacity={hover === null || hover === i ? 1 : 0.45} />
              ))}
              {isLast && d.requested > 0 && FUNNEL_STAGES.map((s, si) => (
                <text key={s.key} x={x0 + si * (barW + 2) + barW / 2} y={y(d[s.key]) - 5} textAnchor="middle"
                  fontSize="10.5" fontWeight="650" fill="var(--ink)" style={{ fontVariantNumeric: 'tabular-nums' }}>
                  {d[s.key]}
                </text>
              ))}
              <text x={cx} y={height - 8} textAnchor="middle" fontSize="11" fill="var(--ink-2)">
                {monthLabel(d.month)}
              </text>
              <rect
                x={pad.left + band * i} y={pad.top} width={band} height={plotH} fill="transparent"
                tabIndex={0}
                aria-label={`${monthLabel(d.month)}: ${d.requested} requested, ${d.shipped} shipped, ${d.converted} converted`}
                onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}
                onFocus={() => setHover(i)} onBlur={() => setHover(null)}
              />
            </g>
          );
        })}
      </svg>
      {hover !== null && (
        <div className="chart-tip" style={{ left: pad.left + band * hover + band / 2, top: y(data[hover].requested) }}>
          <div className="v">
            {data[hover].requested} requested · {data[hover].shipped} shipped · {data[hover].converted} converted
          </div>
          <div className="l">
            {monthLabel(data[hover].month)}{pct(data[hover]) !== null ? ` · ${pct(data[hover])}% converted` : ''}
          </div>
        </div>
      )}
    </div>
  );
}

const MOVE_LABEL = { in: 'IN', out: 'OUT', adjust: 'ADJ' };
const MOVE_KIND = { in: 'ok', out: 'accent', adjust: 'muted' };

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

function greeting() {
  const hour = new Date().getHours();
  return hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
}

// A headline figure. The whole tile opens the page behind it.
function Tile({ to, icon, label, value, sub, alert }) {
  return (
    <Link to={to} className={`stat stat-link ${alert ? 'alert' : ''}`}>
      <div className="stat-top">
        <span className="label">{label}</span>
        <span className="stat-icon"><Icon name={icon} size={15} /></span>
      </div>
      <div className="value">{value}</div>
      {sub && <div className="sub">{sub}</div>}
    </Link>
  );
}

// A dashboard card. `order` places it on a phone, where the two columns
// become one: the short lists that need action come before the charts.
function Panel({ icon, title, hint, link, order, children }) {
  return (
    <section className="card" style={{ order }}>
      <div className="card-title">
        <span className="card-title-main"><Icon name={icon} size={15} />{title}</span>
        {link ? <Link className="card-link" to={link.to}>{link.label}</Link> : hint && <span className="hint">{hint}</span>}
      </div>
      <div className="card-body">{children}</div>
    </section>
  );
}

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export default function Dashboard() {
  const { user } = useAuth();
  const { data, error, loading } = useLoad(() => api('/dashboard'));
  const { data: samples } = useLoad(() => api('/samples/metrics'));
  const { data: domains } = useLoad(() => api('/locker/domains'));

  if (loading) return <div className="splash">Loading dashboard…</div>;
  if (error) return <div className="banner error">{error}</div>;

  const { kpis, lowStock, productionByMonth, recentMovements, upcomingShipments } = data;
  const firstName = (user?.full_name || '').split(' ')[0];
  const samplePipeline = samples
    ? samples.pipeline.requested + samples.pipeline.approved + samples.pipeline.pulled + samples.pipeline.shipped
    : 0;
  // Only domains someone has to act on — a lapsed one takes the website and its
  // mail down with it. "Expiry not recorded" stays on the locker page.
  const renewals = (domains || []).filter((d) => RENEWAL_ALERTS.includes(d.renewal));

  return (
    <>
      <PageHeader
        title={`${greeting()}, ${firstName}`}
        sub={`${WEEKDAYS[new Date().getDay()]} ${fmtDate(todayISO())} — the company at a glance`}
      />

      {renewals.length > 0 && (
        <div className={`banner ${renewals.some((d) => d.renewal === 'expired') ? 'error' : 'warn'}`}>
          <strong>{renewals.length === 1 ? 'A domain needs attention' : `${renewals.length} domains need attention`}:</strong>{' '}
          {renewals.map((d) => `${d.domain} ${renewalText(d)}`).join(' · ')}
          {' · '}<Link to="/locker">open the Asset Locker</Link>
        </div>
      )}

      <NeedsYou />

      <div className="stat-grid kpis">
        <Tile to="/stock" icon="layers" label="Stock on hand" value={`${fmtNum(kpis.stockTonnage)} t`}
          sub={kpis.bagUnits > 0 ? `+ ${fmtNum(kpis.bagUnits)} bags · all warehouses` : 'across all warehouses'} />
        <Tile to="/stock" icon="dollar" label="Stock value" value={fmtMoneyCompact(kpis.stockValue)} sub="at current price list" />
        <Tile to="/production" icon="activity" label="Production this month" value={`${fmtNum(kpis.monthProduction)} t`} sub="all sites" />
        <Tile to="/orders" icon="cart" label="Open orders" value={kpis.openOrders} sub="draft + confirmed" />
        <Tile to="/invoices" icon="invoice" label="Outstanding receivables" value={fmtMoneyCompact(kpis.unpaidAmount)}
          sub={plural(kpis.unpaidCount, 'open invoice')} alert={kpis.unpaidAmount > 0} />
        <Tile to="/shipments" icon="truck" label="In transit" value={kpis.inTransit}
          sub={`${kpis.scheduledShipments} scheduled · ${kpis.equipmentDown} equipment down`} />
        {samples && (
          <Tile to="/samples" icon="beaker" label="Samples in pipeline" value={samplePipeline} alert={samples.overdue.length > 0}
            sub={`${samples.pipeline.requested} to approve · ${samples.overdue.length} overdue · ${plural(samples.followupsDue.length, 'follow-up')} due`} />
        )}
        <Tile to="/expenses?view=pending" icon="check" label="Expenses awaiting approval" value={kpis.pendingExpenseCount}
          alert={kpis.pendingExpenseCount > 0}
          sub={[
            `${fmtMoneyCompact(kpis.pendingExpenseAmount)} pending`,
            kpis.escalatedExpenseCount > 0 && `${kpis.escalatedExpenseCount} escalated`,
            kpis.lateExpenseCount > 0 && `${kpis.lateExpenseCount} late`,
            kpis.draftExpenseCount > 0 && plural(kpis.draftExpenseCount, 'draft'),
          ].filter(Boolean).join(' · ')} />
      </div>

      <div className="dash-columns">
        <div className="dash-col">
          <Panel order={3} icon="activity" title="Production by month" hint="tonnes, last 6 months">
            <ProductionChart data={productionByMonth} />
          </Panel>
          {samples && (
            <Panel order={7} icon="beaker" title="Sample conversion" hint="by month requested">
              <FunnelChart data={samples.funnel} />
            </Panel>
          )}
          <Panel order={8} icon="layers" title="Recent stock movements" link={{ to: '/stock', label: 'All movements' }}>
            <ul className="mini-list">
              {recentMovements.slice(0, 6).map((m) => (
                <li key={m.id}>
                  <div className="who">
                    <div className="t">
                      <Badge kind={MOVE_KIND[m.type]}>{MOVE_LABEL[m.type]}</Badge>{' '}{m.mineral}
                    </div>
                    <div className="s">{m.warehouse} · {fmtDate(m.date)}{m.reference ? ` · ${m.reference}` : ''}</div>
                  </div>
                  <span className="num">{m.type === 'out' ? '−' : m.quantity < 0 ? '' : '+'}{fmtNum(m.quantity)} t</span>
                </li>
              ))}
            </ul>
          </Panel>
        </div>

        <div className="dash-col">
          <Panel order={1} icon="box" title="Low stock" link={{ to: '/stock', label: 'View stock' }}>
            {lowStock.length === 0 ? (
              <p className="all-clear"><Icon name="check" size={15} /> Every product is above its minimum.</p>
            ) : (
              <ul className="mini-list">
                {lowStock.map((m) => (
                  <li key={m.id}>
                    <div className="who">
                      <div className="t">{m.name}</div>
                      <div className="s">minimum {fmtQty(m.min_stock, m.unit)}</div>
                    </div>
                    <div style={{ textAlign: 'right' }}>
                      <div className="num">{fmtQty(m.total, m.unit)}</div>
                      <Badge kind="danger">low</Badge>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
          <Panel order={2} icon="truck" title="Active shipments" link={{ to: '/shipments', label: 'All shipments' }}>
            {upcomingShipments.length === 0 ? (
              <p className="all-clear"><Icon name="check" size={15} /> Nothing scheduled or on the road.</p>
            ) : (
              <ul className="mini-list">
                {upcomingShipments.map((s) => (
                  <li key={s.id}>
                    <div className="who">
                      <div className="t">{s.shipment_number} · {s.customer || s.destination}</div>
                      <div className="s">{fmtDate(s.scheduled_date)}{s.tonnage ? ` · ${fmtNum(s.tonnage)} t` : ''}</div>
                    </div>
                    <StatusBadge status={s.status} />
                  </li>
                ))}
              </ul>
            )}
          </Panel>
          {samples && (
            <>
              <Panel order={4} icon="alert" title="Overdue sample steps" link={{ to: '/samples?overdue=1', label: 'View overdue' }}>
                {samples.overdue.length === 0 ? (
                  <p className="all-clear"><Icon name="check" size={15} /> Every sample is inside its stage window.</p>
                ) : (
                  <ul className="mini-list">
                    {samples.overdue.map((s) => (
                      <li key={s.id}>
                        <div className="who">
                          <div className="t">{s.customer_name}</div>
                          <div className="s">{s.sample_no} · {s.quantity_lb} lb</div>
                          <div className="s late-reason">{s.overdueReason}</div>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </Panel>
              <Panel order={5} icon="users" title="Follow-ups this week" link={{ to: '/samples?status=shipped', label: 'All shipped' }}>
                {samples.followupsDue.length === 0 ? (
                  <p className="all-clear"><Icon name="check" size={15} /> No follow-ups due this week.</p>
                ) : (
                  <ul className="mini-list">
                    {samples.followupsDue.map((s) => (
                      <li key={s.id}>
                        <div className="who">
                          <div className="t">{s.customer_name}</div>
                          <div className="s">{s.sample_no} · {s.mineral_name}</div>
                        </div>
                        <Badge kind={s.overdue ? 'danger' : 'info'}>{fmtDate(s.next_followup_at)}</Badge>
                      </li>
                    ))}
                  </ul>
                )}
              </Panel>
              <Panel order={6} icon="clock" title="Shipped, no outcome" hint="30+ days">
                {samples.staleShipped.length === 0 ? (
                  <p className="all-clear"><Icon name="check" size={15} /> No sample waiting on an outcome past 30 days.</p>
                ) : (
                  <ul className="mini-list">
                    {samples.staleShipped.map((s) => (
                      <li key={s.id}>
                        <div className="who">
                          <div className="t">{s.customer_name}</div>
                          <div className="s">{s.sample_no} · shipped {fmtDate(s.shipped_at)} — close it with a result</div>
                        </div>
                        <Badge kind="danger">{s.days_shipped} days</Badge>
                      </li>
                    ))}
                  </ul>
                )}
              </Panel>
            </>
          )}
        </div>
      </div>
    </>
  );
}
