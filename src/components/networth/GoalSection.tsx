import { useCallback, useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import { Target } from 'lucide-react';
import { Area, CartesianGrid, ComposedChart, Line, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { getNetWorthGoal, setNetWorthGoal } from '../../db/netWorth.js';
import { paceRange, project, trendPerMonth } from '../../db/netWorthSeries.js';
import { ErrorNote, Kpi, Section } from '../planning/ui';
import {
  errorMessage, inputClass, money, moneyWhole, primaryButtonClass, secondaryButtonClass, useDbData, useMutation,
} from '../planning/shared';
import type { DbApi, NetWorthWithOutside } from '../../types';
import { yearTicks } from './chartTicks';

const HISTORY_COLOR = '#257de0';
const GOAL_COLOR = '#008a17';
const toTime = (iso: string) => Date.parse(`${iso}T00:00:00Z`);
const monthYear = (iso: string) => new Date(toTime(iso)).toLocaleDateString(undefined, { month: 'short', year: 'numeric', timeZone: 'UTC' });
const compact = (value: number) => {
  const abs = Math.abs(value);
  const sign = value < 0 ? '−' : '';
  if (abs >= 1e6) return `${sign}$${(abs / 1e6).toFixed(1)}M`;
  return abs >= 1e3 ? `${sign}$${Math.round(abs / 1e3)}K` : `${sign}$${Math.round(abs)}`;
};
const yearsAndMonths = (from: string, to: string) => {
  const [fy, fm] = from.split('-').map(Number);
  const [ty, tm] = to.split('-').map(Number);
  const months = Math.max(0, (ty - fy) * 12 + (tm - fm));
  const y = Math.floor(months / 12);
  const m = months % 12;
  return [y && `${y} year${y === 1 ? '' : 's'}`, m && `${m} month${m === 1 ? '' : 's'}`].filter(Boolean).join(' ') || 'under a month';
};

type ChartRow = { time: number; actual?: number; projected?: number; range?: [number, number] };
const RANGE_COLOR = '#93C5FD';

/** A net worth goal, your recent pace, and where that pace leads. */
export default function GoalSection({ history }: { history: NetWorthWithOutside[] }) {
  const load = useCallback((db: DbApi) => getNetWorthGoal(db), []);
  const { data: goal, error: loadError } = useDbData(load, null as { amount: number; label: string } | null);
  const mutate = useMutation();
  const [editing, setEditing] = useState(false);
  const [amount, setAmount] = useState('');
  const [label, setLabel] = useState('');
  const [error, setError] = useState('');

  const latest = history[history.length - 1];
  const pace = useMemo(() => trendPerMonth(history.map((p) => ({ date: p.date, value: p.netWorth }))), [history]);
  // Today's pace, widened by how much your own 12-month stretches have varied: as far below
  // it as your slower years ran below a typical one, and as far above as your faster ones.
  const range = useMemo(() => paceRange(history), [history]);
  const paces = useMemo(() => (pace === null ? null : {
    low: pace - (range ? range.mid - range.low : 0),
    mid: pace,
    high: pace + (range ? range.high - range.mid : 0),
  }), [pace, range]);
  const outlook = useMemo(() => {
    if (!latest || !paces) return null;
    const target = goal && goal.amount > latest.netWorth ? goal.amount : null;
    const toGoal = (perMonth: number) => (target !== null
      ? project({ from: latest.date, value: latest.netWorth, perMonth, target, months: 360 })
      : null);
    const mid = toGoal(paces.mid);
    const reached = { low: toGoal(paces.low)?.reached ?? null, mid: mid?.reached ?? null, high: toGoal(paces.high)?.reached ?? null };
    // Run to the goal at today's pace when it's within 30 years, otherwise show five years ahead.
    const span = mid?.reached ? Math.max(12, mid.points.length) : 60;
    const line = (perMonth: number) => project({ from: latest.date, value: latest.netWorth, perMonth, months: span }).points;
    const low = line(paces.low);
    const high = line(paces.high);
    return { points: line(paces.mid).map((p, i) => ({ ...p, low: low[i].value, high: high[i].value })), reached };
  }, [latest, paces, goal]);

  const rows: ChartRow[] = useMemo(() => {
    if (!latest || !outlook) return [];
    const startIso = new Date(toTime(latest.date) - 2 * 365 * 86_400_000).toISOString().slice(0, 10);
    const past: ChartRow[] = history.filter((p) => p.date >= startIso).map((p) => ({ time: toTime(p.date), actual: p.netWorth }));
    past[past.length - 1] = { ...past[past.length - 1], projected: latest.netWorth, range: [latest.netWorth, latest.netWorth] };
    return [...past, ...outlook.points.map((p) => ({ time: toTime(p.date), projected: p.value, range: [p.low, p.high] as [number, number] }))];
  }, [history, latest, outlook]);

  if (!latest || history.length < 2) return null;

  const openEditor = () => {
    setAmount(goal ? String(goal.amount) : '');
    setLabel(goal?.label ?? '');
    setError('');
    setEditing(true);
  };
  const save = async (event: FormEvent) => {
    event.preventDefault();
    try {
      await mutate((db) => setNetWorthGoal(db, { amount, label }));
      setEditing(false);
    } catch (err) {
      setError(errorMessage(err, 'Could not save the goal.'));
    }
  };
  const clear = async () => {
    try {
      await mutate((db) => setNetWorthGoal(db, null));
      setEditing(false);
    } catch (err) {
      setError(errorMessage(err, 'Could not clear the goal.'));
    }
  };

  const progress = goal && goal.amount > 0 ? Math.max(0, Math.min(1, latest.netWorth / goal.amount)) : null;
  const done = goal !== null && latest.netWorth >= goal.amount;
  const at = (perMonth: number, months: number) => latest.netWorth + perMonth * months;
  const spread = paces !== null && paces.high - paces.low >= 1;
  const rangeHint = (months: number) => (paces && spread
    ? `${moneyWhole(at(paces.low, months))} to ${moneyWhole(at(paces.high, months))}`
    : 'At this pace');
  const in1y = paces === null ? undefined : at(paces.mid, 12);
  const in5y = paces === null ? undefined : at(paces.mid, 60);
  const goalDate = (iso: string | null) => (iso ? monthYear(iso) : 'not within 30 years');
  const ticks = yearTicks(rows);

  return (
    <Section
      icon={Target}
      title="Goal and outlook"
      description="Your pace over the last 12 months, carried forward in a straight line, with a range as wide as your own 12-month stretches have varied. It's a rough guide, not a forecast."
      action={!editing && (
        <button type="button" className={secondaryButtonClass} onClick={openEditor}>{goal ? 'Edit goal' : 'Set a goal'}</button>
      )}
    >
      <ErrorNote message={loadError || error} />
      {editing && (
        <form onSubmit={save} className="mb-4 rounded-xl border border-gray-200 bg-gray-50 p-3 sm:p-4 flex flex-wrap items-end gap-2">
          <label className="text-sm text-gray-700 space-y-1">
            <span className="block font-medium">Goal</span>
            <input className={inputClass} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="500000" autoFocus />
          </label>
          <label className="text-sm text-gray-700 space-y-1 flex-1 min-w-40">
            <span className="block font-medium">Name (optional)</span>
            <input className={inputClass} value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Half a million" />
          </label>
          <button type="submit" className={primaryButtonClass}>Save</button>
          {goal && <button type="button" className={secondaryButtonClass} onClick={clear}>Remove goal</button>}
          <button type="button" className={secondaryButtonClass} onClick={() => setEditing(false)}>Cancel</button>
        </form>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mb-3">
        <Kpi
          label="Pace"
          value={pace === null ? '—' : `${pace >= 0 ? '+' : '−'}${moneyWhole(Math.abs(pace))}/mo`}
          hint="Trend over the last 12 months"
          tone={pace === null ? 'neutral' : pace >= 0 ? 'good' : 'bad'}
        />
        <Kpi label="In 1 year" value={in1y === undefined ? '—' : moneyWhole(in1y)} hint={rangeHint(12)} />
        <Kpi label="In 5 years" value={in5y === undefined ? '—' : moneyWhole(in5y)} hint={rangeHint(60)} />
      </div>

      {goal && (
        <div className="mb-3">
          <div className="flex items-baseline justify-between text-sm mb-1">
            <span className="font-medium text-gray-900">{goal.label || 'Goal'}: {moneyWhole(goal.amount)}</span>
            <span className="tabular-nums text-gray-600">{progress === null ? '' : `${Math.round(progress * 100)}%`}</span>
          </div>
          <div className="h-2 rounded-full bg-gray-100 overflow-hidden" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress === null ? 0 : Math.round(progress * 100)}>
            <div className="h-full rounded-full" style={{ width: `${(progress ?? 0) * 100}%`, background: GOAL_COLOR }} />
          </div>
          <p className="text-sm text-gray-700 mt-1">
            {done
              ? `Reached. You're ${money(latest.netWorth - goal.amount)} past it.`
              : outlook?.reached.mid
                ? `${money(goal.amount - latest.netWorth)} to go. At this pace you'd get there around ${monthYear(outlook.reached.mid)}, in ${yearsAndMonths(latest.date, outlook.reached.mid)}.`
                : `${money(goal.amount - latest.netWorth)} to go. At this pace it's more than 30 years off.`}
          </p>
          {!done && outlook && spread && (
            <p className="text-xs text-gray-500 mt-0.5">
              At your faster pace: {goalDate(outlook.reached.high)}. At your slower pace: {goalDate(outlook.reached.low)}.
            </p>
          )}
        </div>
      )}

      {rows.length > 1 && (
        <>
          <ul className="flex flex-wrap gap-x-3 gap-y-1 mb-2 text-xs text-gray-600" aria-label="Legend">
            <li className="flex items-center gap-1"><span className="inline-block h-0.5 w-3" style={{ background: HISTORY_COLOR }} aria-hidden="true" />Net worth</li>
            <li className="flex items-center gap-1"><span className="inline-block w-3 border-t-2 border-dashed" style={{ borderColor: HISTORY_COLOR }} aria-hidden="true" />At this pace</li>
            {spread && <li className="flex items-center gap-1"><span className="inline-block h-2.5 w-3 rounded-sm" style={{ background: RANGE_COLOR, opacity: 0.6 }} aria-hidden="true" />Slower to faster</li>}
            {goal && !done && <li className="flex items-center gap-1"><span className="inline-block w-3 border-t-2 border-dashed" style={{ borderColor: GOAL_COLOR }} aria-hidden="true" />Goal</li>}
          </ul>
          <div className="h-56 -ml-2">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={rows} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#E5E7EB" />
                <XAxis
                  dataKey="time"
                  type="number"
                  scale="time"
                  domain={['dataMin', 'dataMax']}
                  ticks={ticks}
                  tickFormatter={(t) => String(new Date(Number(t)).getUTCFullYear())}
                  tick={{ fontSize: 11, fill: '#6B7280' }}
                  tickLine={false}
                  axisLine={false}
                  minTickGap={32}
                />
                <YAxis tickFormatter={(v) => compact(Number(v))} tick={{ fontSize: 11, fill: '#6B7280' }} tickLine={false} axisLine={false} width={56} domain={['auto', 'auto']} />
                {goal && !done && <ReferenceLine y={goal.amount} stroke={GOAL_COLOR} strokeDasharray="6 4" ifOverflow="extendDomain" />}
                <ReferenceLine x={toTime(latest.date)} stroke="#D1D5DB" />
                <Tooltip
                  formatter={(value, name) => (Array.isArray(value)
                    ? [`${money(Number(value[0]))} to ${money(Number(value[1]))}`, 'Slower to faster']
                    : [money(Number(value)), name === 'projected' ? 'At this pace' : 'Net worth'])}
                  labelFormatter={(t) => monthYear(new Date(Number(t)).toISOString().slice(0, 10))}
                />
                {spread && <Area dataKey="range" stroke="none" fill={RANGE_COLOR} fillOpacity={0.35} isAnimationActive={false} connectNulls activeDot={false} />}
                <Line dataKey="actual" stroke={HISTORY_COLOR} strokeWidth={2} dot={false} isAnimationActive={false} connectNulls />
                <Line dataKey="projected" stroke={HISTORY_COLOR} strokeWidth={2} strokeDasharray="5 5" dot={false} isAnimationActive={false} connectNulls />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        </>
      )}
    </Section>
  );
}
