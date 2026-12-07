import { useCallback, useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import { Target } from 'lucide-react';
import { CartesianGrid, ComposedChart, Line, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { getNetWorthGoal, setNetWorthGoal } from '../../db/netWorth.js';
import { project, trendPerMonth } from '../../db/netWorthSeries.js';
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

type ChartRow = { time: number; actual?: number; projected?: number };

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
  const outlook = useMemo(() => {
    if (!latest || pace === null) return null;
    const target = goal && goal.amount > latest.netWorth ? goal.amount : null;
    // Run to the goal when it's within 30 years, otherwise show five years ahead.
    const toGoal = target !== null ? project({ from: latest.date, value: latest.netWorth, perMonth: pace, target, months: 360 }) : null;
    const span = toGoal?.reached ? toGoal.points.length : 60;
    return { ...project({ from: latest.date, value: latest.netWorth, perMonth: pace, months: span }), reached: toGoal?.reached ?? null };
  }, [latest, pace, goal]);

  const rows: ChartRow[] = useMemo(() => {
    if (!latest || !outlook) return [];
    const startIso = new Date(toTime(latest.date) - 2 * 365 * 86_400_000).toISOString().slice(0, 10);
    const past: ChartRow[] = history.filter((p) => p.date >= startIso).map((p) => ({ time: toTime(p.date), actual: p.netWorth }));
    past[past.length - 1] = { ...past[past.length - 1], projected: latest.netWorth };
    return [...past, ...outlook.points.map((p) => ({ time: toTime(p.date), projected: p.value }))];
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
  const in1y = pace === null ? undefined : latest.netWorth + pace * 12;
  const in5y = pace === null ? undefined : latest.netWorth + pace * 60;
  const ticks = yearTicks(rows);

  return (
    <Section
      icon={Target}
      title="Goal and outlook"
      description="Your pace over the last 12 months, carried forward in a straight line. It's a rough guide, not a forecast."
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
        <Kpi label="In 1 year" value={in1y === undefined ? '—' : moneyWhole(in1y)} hint="At this pace" />
        <Kpi label="In 5 years" value={in5y === undefined ? '—' : moneyWhole(in5y)} hint="At this pace" />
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
              : outlook?.reached
                ? `${money(goal.amount - latest.netWorth)} to go. At this pace you'd get there around ${monthYear(outlook.reached)}, in ${yearsAndMonths(latest.date, outlook.reached)}.`
                : `${money(goal.amount - latest.netWorth)} to go. At this pace it's more than 30 years off.`}
          </p>
        </div>
      )}

      {rows.length > 1 && (
        <>
          <ul className="flex flex-wrap gap-x-3 gap-y-1 mb-2 text-xs text-gray-600" aria-label="Legend">
            <li className="flex items-center gap-1"><span className="inline-block h-0.5 w-3" style={{ background: HISTORY_COLOR }} aria-hidden="true" />Net worth</li>
            <li className="flex items-center gap-1"><span className="inline-block w-3 border-t-2 border-dashed" style={{ borderColor: HISTORY_COLOR }} aria-hidden="true" />At this pace</li>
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
                  formatter={(value, name) => [money(Number(value)), name === 'projected' ? 'At this pace' : 'Net worth']}
                  labelFormatter={(t) => monthYear(new Date(Number(t)).toISOString().slice(0, 10))}
                />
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
