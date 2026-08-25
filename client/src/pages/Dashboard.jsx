import { useLayoutEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { useLoad, PageHeader, Badge, StatusBadge } from '../components/ui.jsx';
import { fmtNum, fmtQty, fmtMoneyCompact, fmtMoney, fmtDate, monthLabel } from '../format.js';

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

  return (
    <div className="chart-wrap" ref={wrapRef}>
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

const MOVE_LABEL = { in: 'IN', out: 'OUT', adjust: 'ADJ' };
const MOVE_KIND = { in: 'ok', out: 'accent', adjust: 'muted' };

export default function Dashboard() {
  const { user } = useAuth();
  const { data, error, loading } = useLoad(() => api('/dashboard'));

  if (loading) return <div className="splash">Loading dashboard…</div>;
  if (error) return <div className="banner error">{error}</div>;

  const { kpis, lowStock, productionByMonth, recentMovements, upcomingShipments } = data;
  const firstName = (user?.full_name || '').split(' ')[0];

  return (
    <>
      <PageHeader title={`Welcome back, ${firstName}`} sub="Company overview — inventory, sales and operations at a glance" />

      <div className="stat-grid">
        <div className="stat">
          <div className="label">Stock on hand</div>
          <div className="value">{fmtNum(kpis.stockTonnage)} t</div>
          <div className="sub">{kpis.bagUnits > 0 ? `+ ${fmtNum(kpis.bagUnits)} bags · all warehouses` : 'across all warehouses'}</div>
        </div>
        <div className="stat">
          <div className="label">Stock value</div>
          <div className="value">{fmtMoneyCompact(kpis.stockValue)}</div>
          <div className="sub">at current price list</div>
        </div>
        <div className="stat">
          <div className="label">Production this month</div>
          <div className="value">{fmtNum(kpis.monthProduction)} t</div>
          <div className="sub">all sites</div>
        </div>
        <div className="stat">
          <div className="label">Open orders</div>
          <div className="value">{kpis.openOrders}</div>
          <div className="sub">draft + confirmed</div>
        </div>
        <div className={`stat ${kpis.unpaidAmount > 0 ? 'alert' : ''}`}>
          <div className="label">Outstanding receivables</div>
          <div className="value">{fmtMoneyCompact(kpis.unpaidAmount)}</div>
          <div className="sub">{kpis.unpaidCount} open invoice{kpis.unpaidCount === 1 ? '' : 's'}</div>
        </div>
        <div className="stat">
          <div className="label">Logistics</div>
          <div className="value">{kpis.inTransit}</div>
          <div className="sub">in transit · {kpis.scheduledShipments} scheduled · {kpis.equipmentDown} equipment down</div>
        </div>
        <div className={`stat ${kpis.pendingExpenseCount > 0 ? 'alert' : ''}`}>
          <div className="label">Expenses awaiting approval</div>
          <div className="value">{kpis.pendingExpenseCount}</div>
          <div className="sub">
            {fmtMoneyCompact(kpis.pendingExpenseAmount)} pending
            {kpis.escalatedExpenseCount > 0 ? ` · ${kpis.escalatedExpenseCount} escalated (48h — executive can decide alone)` : ''}
            {kpis.lateExpenseCount > 0 ? ` · ${kpis.lateExpenseCount} late-submitted` : ''}
            {kpis.draftExpenseCount > 0 ? ` · ${kpis.draftExpenseCount} draft` : ''}
            {' · '}<Link to="/expenses?view=pending">review all pending</Link>
          </div>
        </div>
      </div>

      <div className="dash-grid">
        <div className="card">
          <div className="card-title">
            Production by month <span className="hint">tonnes, last 6 months</span>
          </div>
          <div className="card-body">
            <ProductionChart data={productionByMonth} />
          </div>
        </div>
        <div className="card">
          <div className="card-title">
            Low stock alerts <Link to="/stock" style={{ fontSize: 12, fontWeight: 500 }}>View stock</Link>
          </div>
          <div className="card-body">
            {lowStock.length === 0 ? (
              <div className="empty">All minerals above minimum levels.</div>
            ) : (
              <ul className="mini-list">
                {lowStock.map((m) => (
                  <li key={m.id}>
                    <div className="who">
                      <div className="t">{m.name}</div>
                      <div className="s">min {fmtQty(m.min_stock, m.unit)}</div>
                    </div>
                    <div style={{ textAlign: 'right' }}>
                      <div className="num">{fmtQty(m.total, m.unit)}</div>
                      <Badge kind="danger">LOW</Badge>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </div>

      <div className="dash-grid-2">
        <div className="card">
          <div className="card-title">
            Recent stock movements <Link to="/stock" style={{ fontSize: 12, fontWeight: 500 }}>All movements</Link>
          </div>
          <div className="card-body">
            <ul className="mini-list">
              {recentMovements.map((m) => (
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
          </div>
        </div>
        <div className="card">
          <div className="card-title">
            Active shipments <Link to="/shipments" style={{ fontSize: 12, fontWeight: 500 }}>All shipments</Link>
          </div>
          <div className="card-body">
            {upcomingShipments.length === 0 ? (
              <div className="empty">No scheduled or in-transit shipments.</div>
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
          </div>
        </div>
      </div>
    </>
  );
}
