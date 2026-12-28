import { useMemo, useState } from 'react';
import {
  Area, Brush, CartesianGrid, ComposedChart, Line, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts';
import { categorySeries, rangeStart, viewTotals } from '../../db/netWorthSeries.js';
import { Empty } from '../planning/ui';
import { money, moneyWhole } from '../planning/shared';
import type { NetWorthWithOutside } from '../../types';

const LINE_COLOR = '#1F2937';
const AREA_COLOR = '#257de0';
const DAY_MS = 86_400_000;

const RANGES = [
  { key: '1m', label: '1M' },
  { key: '3m', label: '3M' },
  { key: '6m', label: '6M' },
  { key: 'ytd', label: 'YTD' },
  { key: '1y', label: '1Y' },
  { key: '5y', label: '5Y' },
  { key: 'all', label: 'All' },
] as const;
type RangeKey = (typeof RANGES)[number]['key'];
type View = 'total' | 'liquid' | 'equity' | 'bands';
const VIEWS: { key: View; label: string; title: string }[] = [
  { key: 'total', label: 'Total', title: 'Net worth' },
  { key: 'liquid', label: 'Liquid', title: 'Liquid net worth' },
  { key: 'equity', label: 'Home equity', title: 'Home equity' },
  { key: 'bands', label: 'By category', title: 'Net worth' },
];

const toTime = (iso: string) => Date.parse(`${iso}T00:00:00Z`);
const isoOf = (time: number) => new Date(time).toISOString().slice(0, 10);
const dateLabel = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
};
const signed = (value: number, format = moneyWhole) => `${value >= 0 ? '+' : '−'}${format(Math.abs(value))}`;
const pct = (change: number, base: number) => (base !== 0 ? ` (${change >= 0 ? '+' : '−'}${Math.abs((change / Math.abs(base)) * 100).toFixed(1)}%)` : '');
// Axis labels: $1.2M and $350K read faster than $1,200,000.
const compact = (value: number) => {
  const abs = Math.abs(value);
  const sign = value < 0 ? '−' : '';
  if (abs >= 1e6) return `${sign}$${(abs / 1e6).toFixed(abs >= 1e7 ? 0 : 1)}M`;
  if (abs >= 1e3) return `${sign}$${Math.round(abs / 1e3)}K`;
  return `${sign}$${Math.round(abs)}`;
};

/** Ticks on month or year boundaries, so the axis reads as a calendar. */
function timeTicks(start: number, end: number): { ticks: number[]; format: (time: number) => string } {
  const spanDays = (end - start) / DAY_MS;
  const first = new Date(start);
  if (spanDays > 3 * 366) {
    const ticks: number[] = [];
    for (let y = first.getUTCFullYear() + (first.getUTCMonth() > 0 || first.getUTCDate() > 1 ? 1 : 0); Date.UTC(y, 0, 1) <= end; y += 1) {
      ticks.push(Date.UTC(y, 0, 1));
    }
    return { ticks, format: (t) => String(new Date(t).getUTCFullYear()) };
  }
  if (spanDays <= 45) {
    const ticks: number[] = [];
    for (let t = start; t <= end; t += 7 * DAY_MS) ticks.push(t);
    return { ticks, format: (t) => new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' }) };
  }
  const step = [1, 2, 3, 6].find((months) => spanDays / 30.4 / months <= 7) ?? 12;
  const ticks: number[] = [];
  const y = first.getUTCFullYear();
  let m = first.getUTCMonth() + (first.getUTCDate() > 1 ? 1 : 0);
  m = Math.ceil(m / step) * step;
  for (let t = Date.UTC(y, m, 1); t <= end; m += step, t = Date.UTC(y, m, 1)) ticks.push(t);
  return { ticks, format: (t) => new Date(t).toLocaleDateString(undefined, { month: 'short', year: '2-digit', timeZone: 'UTC' }) };
}

type Row = NetWorthWithOutside & { time: number; previous: number | null };
type BandRow = { time: number; date: string; netWorth: number; [band: string]: number | string };

function TotalTooltip({ active, payload, base }: { active?: boolean; payload?: { payload: Row }[]; base: Row | undefined }) {
  const point = active ? payload?.[0]?.payload : undefined;
  if (!point) return null;
  return (
    <div className="rounded-lg border border-gray-200 bg-white px-3 py-2 text-xs shadow-md space-y-0.5">
      <p className="font-medium text-gray-900">{dateLabel(point.date)}</p>
      <p className="tabular-nums text-sm font-semibold text-gray-900">{money(point.netWorth)}</p>
      {point.previous !== null && (
        <p className="tabular-nums text-gray-600">{signed(point.netWorth - point.previous, money)} since the figure before</p>
      )}
      {base && base !== point && (
        <p className="tabular-nums text-gray-600">{signed(point.netWorth - base.netWorth)}{pct(point.netWorth - base.netWorth, base.netWorth)} since {dateLabel(base.date)}</p>
      )}
      <p className="text-gray-500">
        {point.source === 'fidelity' ? 'Fidelity snapshot' : 'Entered by hand'}
        {point.outside ? ` · incl. ${moneyWhole(point.outside)} outside Fidelity` : ''}
      </p>
    </div>
  );
}

function BandTooltip({ active, payload, bands }: {
  active?: boolean;
  payload?: { payload: BandRow }[];
  bands: { key: string; color: string }[];
}) {
  const row = active ? payload?.[0]?.payload : undefined;
  if (!row) return null;
  return (
    <div className="rounded-lg border border-gray-200 bg-white px-3 py-2 text-xs shadow-md">
      <p className="font-medium text-gray-900 mb-1">{dateLabel(row.date)}</p>
      <table className="tabular-nums">
        <tbody>
          {[...bands].reverse().map((b) => (
            <tr key={b.key}>
              <td className="pr-2"><span className="inline-block h-2.5 w-2.5 rounded-sm align-middle" style={{ background: b.color }} /></td>
              <td className="pr-4 text-gray-600">{b.key}</td>
              <td className="text-right text-gray-900">{money(Number(row[b.key] ?? 0))}</td>
            </tr>
          ))}
          <tr className="border-t border-gray-200">
            <td />
            <td className="pr-4 pt-1 font-medium text-gray-900">Net worth</td>
            <td className="pt-1 text-right font-semibold text-gray-900">{money(row.netWorth)}</td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}

/**
 * The net worth chart: a range picker, a total or by-category view, a header that reads
 * out the hovered point against the start of the range, and a brush to zoom in.
 */
export default function NetWorthChart({ history }: { history: NetWorthWithOutside[] }) {
  const [range, setRange] = useState<RangeKey>('1y');
  const [view, setView] = useState<View>('total');
  const [hovered, setHovered] = useState<Row | null>(null);

  const latest = history[history.length - 1];
  const start = latest ? rangeStart(latest.date, range) : null;

  // Liquid and home equity come from each snapshot's accounts, so they skip hand-entered totals.
  const series = useMemo(() => {
    if (view !== 'liquid' && view !== 'equity') return history;
    return history
      .filter((p) => p.source === 'fidelity' && p.accounts.length > 0)
      .map((p) => ({ ...p, netWorth: viewTotals(p)[view === 'liquid' ? 'liquid' : 'equity'], outside: 0 }));
  }, [history, view]);

  const rows: Row[] = useMemo(() => {
    const inRange = start ? series.filter((p) => p.date >= start) : series;
    // Carry the point just before the range so its first figure has a "since before" change.
    const firstIndex = series.indexOf(inRange[0]);
    return inRange.map((p, i) => {
      const prev = i > 0 ? inRange[i - 1] : series[firstIndex - 1];
      return { ...p, time: toTime(p.date), previous: prev ? prev.netWorth : null };
    });
  }, [series, start]);

  const bandData = useMemo(() => {
    const { bands, rows: all } = categorySeries(history);
    const inRange = start ? all.filter((r) => r.date >= start) : all;
    return { bands, rows: inRange.map((r): BandRow => ({ ...r, time: toTime(r.date) })) };
  }, [history, start]);

  const data = view === 'bands' ? bandData.rows : rows;
  const axis = useMemo(
    () => (data.length > 1 ? timeTicks(data[0].time, data[data.length - 1].time) : null),
    [data],
  );
  if (!latest || history.length < 2) return null;

  const base = rows[0];
  const shown = hovered ?? rows[rows.length - 1];
  const change = shown && base ? shown.netWorth - base.netWorth : 0;
  const high = rows.reduce<Row | undefined>((best, r) => (!best || r.netWorth > best.netWorth ? r : best), undefined);
  const manualCount = rows.filter((r) => r.source === 'manual').length;
  const hasBands = bandData.bands.length > 0;

  const xAxis = (
    <XAxis
      dataKey="time"
      type="number"
      scale="time"
      domain={['dataMin', 'dataMax']}
      ticks={axis?.ticks}
      tickFormatter={(t) => axis?.format(Number(t)) ?? isoOf(Number(t))}
      tick={{ fontSize: 11, fill: '#6B7280' }}
      tickLine={false}
      axisLine={false}
      minTickGap={16}
    />
  );
  const yAxis = (
    <YAxis
      tickFormatter={(v) => compact(Number(v))}
      tick={{ fontSize: 11, fill: '#6B7280' }}
      tickLine={false}
      axisLine={false}
      width={56}
      domain={view !== 'bands' ? ['auto', 'auto'] : [(min: number) => Math.min(0, min), 'auto']}
    />
  );
  const brush = data.length > 20 && (
    <Brush
      dataKey="time"
      height={22}
      stroke="#9CA3AF"
      travellerWidth={8}
      tickFormatter={(t) => dateLabel(isoOf(Number(t)))}
    >
      <ComposedChart data={data as Array<{ netWorth: number }>} stackOffset="sign">
        <YAxis yAxisId="brush" hide domain={['auto', 'auto']} />
        <Line yAxisId="brush" type="monotone" dataKey="netWorth" stroke="#9CA3AF" strokeWidth={1} dot={false} activeDot={false} isAnimationActive={false} />
      </ComposedChart>
    </Brush>
  );

  return (
    <div className="mb-4">
      <div className="flex flex-wrap items-end justify-between gap-2 mb-2">
        <div className="min-w-0" aria-live="polite">
          <p className="text-xs text-gray-500">{VIEWS.find((v) => v.key === view)?.title} · {hovered ? dateLabel(hovered.date) : `latest, ${dateLabel(rows[rows.length - 1]?.date ?? latest.date)}`}</p>
          <p className="tabular-nums text-lg font-semibold text-gray-900">{shown ? money(shown.netWorth) : '—'}</p>
          {base && shown && shown !== base && (
            <p className={`tabular-nums text-xs font-medium ${change >= 0 ? 'text-emerald-700' : 'text-red-700'}`}>
              {change >= 0 ? '▲' : '▼'} {signed(change)}{pct(change, base.netWorth)} since {dateLabel(base.date)}
            </p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {hasBands && (
            <div className="flex rounded-lg border border-gray-200 p-0.5" role="group" aria-label="Chart view">
              {VIEWS.map(({ key, label }) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setView(key)}
                  aria-pressed={view === key}
                  className={`px-2.5 py-1 rounded-md text-xs font-medium ${view === key ? 'bg-gray-900 text-white' : 'text-gray-600 hover:bg-gray-100'}`}
                >
                  {label}
                </button>
              ))}
            </div>
          )}
          <div className="flex gap-0.5" role="group" aria-label="Chart range">
            {RANGES.map((r) => (
              <button
                key={r.key}
                type="button"
                onClick={() => setRange(r.key)}
                aria-pressed={range === r.key}
                className={`px-2 py-1 rounded-md text-xs font-medium ${range === r.key ? 'bg-primary-50 text-primary-600' : 'text-gray-500 hover:bg-gray-100'}`}
              >
                {r.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {view === 'bands' && (
        <ul className="flex flex-wrap gap-x-3 gap-y-1 mb-2 text-xs text-gray-600" aria-label="Legend">
          {bandData.bands.map((b) => (
            <li key={b.key} className="flex items-center gap-1">
              <span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: b.color }} aria-hidden="true" />
              {b.key}
            </li>
          ))}
          <li className="flex items-center gap-1">
            <span className="inline-block h-0.5 w-3 bg-gray-800" aria-hidden="true" /> Net worth
          </li>
        </ul>
      )}

      <div className="h-64 sm:h-80 -ml-2">
        {data.length < 2 ? (
          <Empty>{view === 'bands' ? 'Fewer than two Fidelity snapshots in this range. Pick a longer range.' : 'Only one figure in this range. Pick a longer range.'}</Empty>
        ) : view !== 'bands' ? (
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart
              data={rows}
              margin={{ top: 8, right: 12, bottom: 0, left: 0 }}
              onMouseMove={(state) => {
                const index = Number(state?.activeTooltipIndex);
                setHovered(Number.isInteger(index) ? rows[index] ?? null : null);
              }}
              onMouseLeave={() => setHovered(null)}
            >
              <defs>
                <linearGradient id="nwFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={AREA_COLOR} stopOpacity={0.18} />
                  <stop offset="100%" stopColor={AREA_COLOR} stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#E5E7EB" />
              {xAxis}
              {yAxis}
              {base && (
                <ReferenceLine y={base.netWorth} stroke="#9CA3AF" strokeDasharray="4 4" ifOverflow="extendDomain" />
              )}
              <Tooltip content={<TotalTooltip base={base} />} cursor={{ stroke: '#9CA3AF', strokeWidth: 1 }} />
              <Area
                type="monotone"
                dataKey="netWorth"
                name="Net worth"
                stroke={AREA_COLOR}
                strokeWidth={2}
                fill="url(#nwFill)"
                baseValue="dataMin"
                dot={(props: { cx?: number; cy?: number; payload?: Row; index?: number }) => {
                  const { cx, cy, payload, index } = props;
                  // Hand-entered figures show as hollow rings so they read as estimates.
                  if (payload?.source !== 'manual' || cx === undefined || cy === undefined || rows.length > 150) {
                    return <g key={`d${index}`} />;
                  }
                  return <circle key={`d${index}`} cx={cx} cy={cy} r={3.5} fill="#fff" stroke={AREA_COLOR} strokeWidth={1.5} />;
                }}
                activeDot={{ r: 5, stroke: '#fff', strokeWidth: 2 }}
                isAnimationActive={false}
              />
              {brush}
            </ComposedChart>
          </ResponsiveContainer>
        ) : (
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={bandData.rows} stackOffset="sign" margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#E5E7EB" />
              {xAxis}
              {yAxis}
              <ReferenceLine y={0} stroke="#9CA3AF" />
              <Tooltip content={<BandTooltip bands={bandData.bands} />} cursor={{ stroke: '#9CA3AF', strokeWidth: 1 }} />
              {bandData.bands.map((b) => (
                <Area
                  key={b.key}
                  type="monotone"
                  dataKey={b.key}
                  stackId={b.debt ? 'debts' : 'assets'}
                  stroke="#fff"
                  strokeWidth={1}
                  fill={b.color}
                  fillOpacity={0.85}
                  isAnimationActive={false}
                />
              ))}
              <Line type="monotone" dataKey="netWorth" stroke={LINE_COLOR} strokeWidth={2} dot={false} isAnimationActive={false} />
              {brush}
            </ComposedChart>
          </ResponsiveContainer>
        )}
      </div>

      <p className="mt-1 text-xs text-gray-500">
        {view !== 'bands'
          ? [
            view === 'liquid' && 'Liquid: cash, taxable investments and accounts outside Fidelity that aren\'t retirement, less credit cards. No retirement accounts, home or mortgage.',
            view === 'equity' && 'Home equity: real estate less loans.',
            high && `High in this range: ${moneyWhole(high.netWorth)} on ${dateLabel(high.date)}.`,
            manualCount > 0 && rows.length <= 150 && 'Rings mark figures entered by hand.',
            data.length > 20 && 'Drag the handles under the chart to zoom.',
          ].filter(Boolean).join(' ')
          : 'Only Fidelity snapshots have a breakdown; debts sit below zero. Accounts outside Fidelity are their own band.'}
      </p>
    </div>
  );
}
