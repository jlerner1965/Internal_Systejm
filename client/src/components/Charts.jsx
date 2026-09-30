// The house charts — a single-series column chart and the sample funnel —
// drawn by hand in SVG so they read the same on the dashboard and on
// Marketing: hairline grid, ≤24px bars with 4px rounded data-ends, a direct
// label on the latest bar only, a hover tooltip on each.
import { useLayoutEffect, useRef, useState } from 'react';
import { fmtNum, monthLabel, todayISO } from '../format.js';

// Chart series (design/SPEC.md): the link teal for a single series, the lighter
// series teal on hover.
const BAR = '#0b6a85';
const BAR_HOVER = '#4f8ea0';

function niceStep(rough) {
  const pow = 10 ** Math.floor(Math.log10(rough || 1));
  for (const m of [1, 2, 2.5, 5, 10]) {
    if (m * pow >= rough) return m * pow;
  }
  return 10 * pow;
}

// Single-series column chart: ≤24px bars, 4px rounded data-end, square baseline,
// hairline gridlines, per-bar hover tooltip, direct label on the last bar only.
// `data` is [{ month, quantity }] by default — `xKey` and `label` take any
// other series (Marketing's days); `fmt` prints a value; `what` names it. A
// long series labels only every few bars (`tickEvery` sets how many, for a
// narrow chart). `headline` replaces the month line. `whole` keeps the grid
// on whole numbers, for counts.
export function ColumnChart({ data, fmt = fmtNum, what, ariaLabel, xKey = 'month', label = monthLabel, headline, tickEvery, whole = false }) {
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
  const pad = { top: 18, right: 18, bottom: 26, left: 44 }; // room for the last day's label
  const plotW = Math.max(width - pad.left - pad.right, 60);
  const plotH = height - pad.top - pad.bottom;
  // A month with no figures (quantity null) is not a zero: it gets no bar,
  // a dashed stub on the baseline, and says so.
  const max = Math.max(...data.map((d) => d.quantity ?? 0), 1);
  const step = whole ? Math.max(1, Math.ceil(niceStep(max / 4))) : niceStep(max / 4);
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
  const running = current[xKey] === todayISO().slice(0, 7);
  const labelEvery = tickEvery || (data.length > 31 ? Math.ceil(data.length / 6) : 1);

  return (
    <div className="chart-wrap" ref={wrapRef}>
      {headline || (
        <div className="chart-headline">
          <span className="big">{current.quantity == null ? '—' : fmt(current.quantity)}</span>
          <span className="note">
            {current.quantity == null ? 'no figures yet for' : running ? 'so far in' : 'in'} {label(current[xKey])}
            {previous && previous.quantity != null && ` · ${fmt(previous.quantity)} in ${label(previous[xKey])}`}
          </span>
        </div>
      )}
      <svg width={width} height={height} role="img" aria-label={ariaLabel}>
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
            <g key={d[xKey]}>
              {d.quantity == null
                ? <line x1={cx - barW / 2} x2={cx + barW / 2} y1={pad.top + plotH - 1.5} y2={pad.top + plotH - 1.5} stroke="var(--ink-3)" strokeWidth="1.5" strokeDasharray="2 2" />
                : <path d={barPath(cx, d.quantity)} fill={hover === i ? BAR_HOVER : BAR} />}
              {isLast && d.quantity > 0 && (
                <text x={cx} y={y(d.quantity) - 6} textAnchor="middle" fontSize="11.5" fontWeight="650" fill="var(--ink)" style={{ fontVariantNumeric: 'tabular-nums' }}>
                  {fmtNum(d.quantity)}
                </text>
              )}
              {(data.length - 1 - i) % labelEvery === 0 && (
                <text x={cx} y={height - 8} textAnchor="middle" fontSize="11" fill="var(--ink-2)">
                  {label(d[xKey])}
                </text>
              )}
              <rect
                x={pad.left + band * i} y={pad.top} width={band} height={plotH} fill="transparent"
                tabIndex={0} aria-label={`${label(d[xKey])}: ${d.quantity == null ? 'no figures' : fmt(d.quantity)}`}
                onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}
                onFocus={() => setHover(i)} onBlur={() => setHover(null)}
              />
            </g>
          );
        })}
      </svg>
      {hover !== null && (
        <div className="chart-tip" style={{ left: pad.left + band * hover + band / 2, top: y(data[hover].quantity ?? 0) }}>
          <div className="v">{data[hover].quantity == null ? 'No figures' : fmt(data[hover].quantity)}</div>
          <div className="l">{label(data[hover][xKey])} {what}</div>
        </div>
      )}
    </div>
  );
}

// Sample funnel: three ordered stages of one cohort, so a single-hue teal
// ramp light→dark (monotone lightness), the SPEC's chart series. The bars
// keep a fixed order and a legend, which is what tells the steps apart; the
// steps are closer in contrast than the pre-v2 ramp was.
const FUNNEL_STAGES = [
  { key: 'requested', label: 'Requested', color: '#4f8ea0' },
  { key: 'shipped', label: 'Shipped', color: '#0b6a85' },
  { key: 'converted', label: 'Converted', color: '#0e3540' },
];

// Grouped 3-bar cohort funnel per month, in the house chart idiom: hairline
// grid, 4px rounded data-ends, band-wide hover tooltip, direct labels on the
// latest month only, legend above (three series).
export function FunnelChart({ data }) {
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
