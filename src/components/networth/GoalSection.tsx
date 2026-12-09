import { useCallback, useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import { Target } from 'lucide-react';
import { Area, CartesianGrid, ComposedChart, Line, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import {
  getGoalExcludesHome, getLoanOrigin, getLoanRate, getNetWorthGoal, getOutlookSettings, setGoalExcludesHome, setNetWorthGoal, setOutlookSettings,
} from '../../db/netWorth.js';
import type { OutlookSettings } from '../../db/netWorth.js';
import {
  DEFAULT_RETURNS, growthOutlook, loanSchedule, loanSeries, trendPerMonth, viewTotals, withoutHomeEquity,
} from '../../db/netWorthSeries.js';
import { getMonthlySavingsRate, getSplitSetAside } from '../../db/features.js';
import { getEmployerHsa, getMatchRules, getPayslips, payrollPerMonth } from '../../db/payslips.js';
import { ErrorNote, Kpi, Section } from '../planning/ui';
import {
  errorMessage, inputClass, money, moneyWhole, primaryButtonClass, secondaryButtonClass, todayIso, useDbData, useMutation,
} from '../planning/shared';
import type { DbApi, NetWorthWithOutside } from '../../types';
import { yearTicks } from './chartTicks';

const HISTORY_COLOR = '#257de0';
const GOAL_COLOR = '#008a17';
const toTime = (iso: string) => Date.parse(`${iso}T00:00:00Z`);
const monthYear = (iso: string) => new Date(toTime(iso)).toLocaleDateString(undefined, { month: 'short', year: 'numeric', timeZone: 'UTC' });
const signedWhole = (value: number) => `${value < 0 ? '−' : ''}${moneyWhole(Math.abs(value))}`;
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
const LEVELS = ['low', 'mid', 'high'] as const;
type Level = typeof LEVELS[number];
const LEVEL_NAMES: Record<Level, string> = { low: 'Pessimistic', mid: 'Realistic', high: 'Optimistic' };

/** A net worth goal, your recent pace, and where that pace leads. */
export default function GoalSection({ history: allHistory }: { history: NetWorthWithOutside[] }) {
  const today = todayIso();
  const load = useCallback(async (db: DbApi) => {
    // The last 12 full months: this month isn't over, so its income may not be in yet.
    const months = (await getMonthlySavingsRate(db, { months: 13, today })).slice(0, -1);
    const withTransactions = months.filter((m) => m.income > 0 || m.spent > 0);
    const end = new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)) - 1, 0)).toISOString().slice(0, 10);
    return {
      goal: await getNetWorthGoal(db),
      settings: await getOutlookSettings(db),
      excludeHome: await getGoalExcludesHome(db),
      // What you saved from take-home pay: income less spending, averaged over months with transactions.
      fromTransactions: withTransactions.length
        ? { perMonth: withTransactions.reduce((sum, m) => sum + m.saved, 0) / withTransactions.length, months: withTransactions.length }
        : null,
      payroll: payrollPerMonth(await getPayslips(db), await getMatchRules(db), await getEmployerHsa(db)),
      // Extra principal a split payment already moved out of spending (so it's in the
      // transaction saving above).
      setAside: months.length ? await getSplitSetAside(db, { start: `${months[0].month}-01`, end }) : null,
      loan: { origin: await getLoanOrigin(db), rate: await getLoanRate(db) },
    };
  }, [today]);
  const { data: { goal, settings, excludeHome, fromTransactions, payroll, setAside, loan }, error: loadError } = useDbData(load, {
    goal: null as { amount: number; label: string } | null,
    settings: null as OutlookSettings | null,
    excludeHome: false,
    fromTransactions: null as { perMonth: number; months: number } | null,
    payroll: null as ReturnType<typeof payrollPerMonth>,
    setAside: null as { perMonth: number; months: number; description: string } | null,
    loan: { origin: null, rate: null } as { origin: Awaited<ReturnType<typeof getLoanOrigin>>; rate: number | null },
  });
  // Everything below runs on this series: net worth, or net worth less home equity.
  const hasHome = useMemo(() => allHistory.some((p) => Math.abs(viewTotals(p).equity) >= 1), [allHistory]);
  const history = useMemo(
    () => (excludeHome && hasHome ? withoutHomeEquity(allHistory, { since: loan.origin?.date ?? null }) : allHistory),
    [allHistory, excludeHome, hasHome, loan.origin],
  );
  const toggleHome = async (exclude: boolean) => {
    try {
      await mutate((db) => setGoalExcludesHome(db, exclude));
    } catch (err) {
      setError(errorMessage(err, 'Could not change that.'));
    }
  };
  const seriesName = excludeHome && hasHome ? 'Without home' : 'Net worth';
  const returns = settings?.returns ?? DEFAULT_RETURNS;
  const savings = settings?.savings ?? null;
  const [draft, setDraft] = useState<Record<`${Level}${'Return' | 'Saving'}`, string> | null>(null);
  const mutate = useMutation();
  const [editing, setEditing] = useState(false);
  const [amount, setAmount] = useState('');
  const [label, setLabel] = useState('');
  const [error, setError] = useState('');

  const latest = history[history.length - 1];
  const pace = useMemo(() => trendPerMonth(history.map((p) => ({ date: p.date, value: p.netWorth }))), [history]);
  // What's invested, from the latest snapshot with account detail.
  const invested = useMemo(() => {
    const snapshot = [...history].reverse().find((p) => p.accounts.length > 0 || Object.keys(p.outsideByAccount).length > 0);
    return snapshot ? Math.max(0, viewTotals(snapshot).invested) : 0;
  }, [history]);
  // Mortgage principal is saving too, though the payment shows as spending. With the
  // loan's start and rate, that's the scheduled principal in this month's payment (extra
  // principal you pay is already saving in your transactions). Without them, it's the
  // paydown trend less any extra principal a split payment already set aside. Without
  // home equity, principal isn't saving at all, so the extra principal in your
  // transactions comes back out.
  const principal = useMemo(() => {
    if (excludeHome && hasHome) return { amount: -(setAside?.perMonth ?? 0), scheduled: false };
    const owed = loanSeries(allHistory);
    const now = owed[owed.length - 1];
    if (now && now.value > 0 && loan.origin && loan.rate !== null) {
      const schedule = loanSchedule({
        originDate: loan.origin.date, amount: loan.origin.amount, ratePct: loan.rate, asOf: now.date, balance: now.value,
        termMonths: loan.origin.termYears ? loan.origin.termYears * 12 : null,
      });
      if (schedule) return { amount: Math.max(0, schedule.payment - (now.value * loan.rate) / 1200), scheduled: true };
    }
    const paydown = trendPerMonth(owed);
    if (paydown === null || paydown >= 0) return { amount: 0, scheduled: false };
    return { amount: Math.max(0, -paydown - (setAside?.perMonth ?? 0)), scheduled: false };
  }, [allHistory, excludeHome, hasHome, setAside, loan]);
  // The saving a blank field uses: transactions, payroll and principal when there are
  // transactions to go on; otherwise the outlook estimates it from your pace.
  const baseSaving = fromTransactions ? fromTransactions.perMonth + (payroll?.total ?? 0) + principal.amount : null;
  const outlook = useMemo(() => {
    if (!latest || pace === null) return null;
    const target = goal && goal.amount > latest.netWorth ? goal.amount : null;
    const all = growthOutlook({ from: latest.date, netWorth: latest.netWorth, invested, perMonth: pace, returns, savings, baseSaving, target });
    const reached = { low: all.low.reached, mid: all.mid.reached, high: all.high.reached };
    // Run to the goal in the middle outlook when it's within 30 years, otherwise five years ahead.
    const span = reached.mid ? Math.max(12, all.mid.points.findIndex((p) => p.date === reached.mid) + 1) : 60;
    const points = all.mid.points.slice(0, span).map((p, i) => ({ ...p, low: all.low.points[i].value, high: all.high.points[i].value }));
    const ahead = (months: number) => ({ low: all.low.points[months - 1].value, mid: all.mid.points[months - 1].value, high: all.high.points[months - 1].value });
    return { points, reached, saving: all.saving, in1y: ahead(12), in5y: ahead(60) };
  }, [latest, pace, goal, invested, returns, savings, baseSaving]);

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
  const spread = outlook !== null && outlook.in5y.high - outlook.in5y.low >= 1;
  const rangeHint = (at: { low: number; high: number } | undefined) => (at && spread
    ? `${moneyWhole(at.low)} to ${moneyWhole(at.high)}`
    : 'At this pace');
  const in1y = outlook?.in1y.mid;
  const in5y = outlook?.in5y.mid;
  const fields = draft ?? Object.fromEntries(LEVELS.flatMap((k) => [
    [`${k}Return`, String(returns[k])],
    [`${k}Saving`, savings?.[k] === null || savings?.[k] === undefined ? '' : String(savings[k])],
  ])) as Record<`${Level}${'Return' | 'Saving'}`, string>;
  const saveOutlooks = async (event: FormEvent) => {
    event.preventDefault();
    if (!draft) return;
    try {
      await mutate((db) => setOutlookSettings(db, {
        returns: { low: draft.lowReturn, mid: draft.midReturn, high: draft.highReturn },
        savings: { low: draft.lowSaving, mid: draft.midSaving, high: draft.highSaving },
      }));
      setDraft(null);
      setError('');
    } catch (err) {
      setError(errorMessage(err, 'Could not save the outlooks.'));
    }
  };
  const resetOutlooks = async () => {
    try {
      await mutate((db) => setOutlookSettings(db, null));
      setDraft(null);
    } catch (err) {
      setError(errorMessage(err, 'Could not reset the outlooks.'));
    }
  };
  const goalDate = (iso: string | null) => (iso ? monthYear(iso) : 'not within 30 years');
  const ticks = yearTicks(rows);

  return (
    <Section
      icon={Target}
      title="Goal and outlook"
      description="Three outlooks, each your investments growing at a yearly return plus a monthly saving. Both are yours to set. It's a rough guide, not a forecast."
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

      {hasHome && (
        <div className="flex gap-0.5 mb-3" role="group" aria-label="What the goal counts">
          {[{ value: false, text: 'All of net worth' }, { value: true, text: 'Without home equity' }].map((o) => (
            <button
              key={o.text}
              type="button"
              aria-pressed={excludeHome === o.value}
              onClick={() => toggleHome(o.value)}
              className={`px-2 py-1 rounded-md text-xs font-medium ${excludeHome === o.value ? 'bg-primary-50 text-primary-600' : 'text-gray-500 hover:bg-gray-100'}`}
            >
              {o.text}
            </button>
          ))}
          {excludeHome && <span className="self-center ml-2 text-xs text-gray-500">Home value less the mortgage is left out of the goal, pace and outlooks.</span>}
        </div>
      )}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mb-3">
        <Kpi
          label="Pace"
          value={pace === null ? '—' : `${pace >= 0 ? '+' : '−'}${moneyWhole(Math.abs(pace))}/mo`}
          hint="Trend over the last 12 months"
          tone={pace === null ? 'neutral' : pace >= 0 ? 'good' : 'bad'}
        />
        <Kpi label="In 1 year" value={in1y === undefined ? '—' : moneyWhole(in1y)} hint={rangeHint(outlook?.in1y)} />
        <Kpi label="In 5 years" value={in5y === undefined ? '—' : moneyWhole(in5y)} hint={rangeHint(outlook?.in5y)} />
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
                ? `${money(goal.amount - latest.netWorth)} to go. Realistically you'd get there around ${monthYear(outlook.reached.mid)}, in ${yearsAndMonths(latest.date, outlook.reached.mid)}.`
                : `${money(goal.amount - latest.netWorth)} to go. Realistically it's more than 30 years off.`}
          </p>
          {!done && outlook && spread && (
            <p className="text-xs text-gray-500 mt-0.5">
              Optimistic: {goalDate(outlook.reached.high)}. Pessimistic: {goalDate(outlook.reached.low)}.
            </p>
          )}
        </div>
      )}

      {outlook && (
        <form onSubmit={saveOutlooks} className="mb-3 text-sm">
          <div className="grid grid-cols-3 gap-2 max-w-md">
            {LEVELS.map((k) => (
              <fieldset key={k} className="space-y-1 min-w-0">
                <legend className="text-xs font-semibold text-gray-700">{LEVEL_NAMES[k]}</legend>
                <label className="block text-xs text-gray-600">
                  Return (%/yr)
                  <input className={inputClass} inputMode="decimal" value={fields[`${k}Return`]} onChange={(e) => setDraft({ ...fields, [`${k}Return`]: e.target.value })} />
                </label>
                <label className="block text-xs text-gray-600">
                  Saving ($/mo)
                  <input
                    className={inputClass}
                    inputMode="decimal"
                    value={fields[`${k}Saving`]}
                    placeholder={String(Math.round(outlook.saving))}
                    onChange={(e) => setDraft({ ...fields, [`${k}Saving`]: e.target.value })}
                  />
                </label>
              </fieldset>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-2 mt-2">
            {draft !== null && (
              <>
                <button type="submit" className={secondaryButtonClass}>Save</button>
                <button type="button" className={secondaryButtonClass} onClick={() => { setDraft(null); setError(''); }}>Cancel</button>
              </>
            )}
            {draft === null && settings && <button type="button" className={secondaryButtonClass} onClick={resetOutlooks}>Reset</button>}
            <p className="text-xs text-gray-500 flex-1 min-w-48">
              Growth on {moneyWhole(invested)} invested, plus each month's saving. A blank saving uses about {signedWhole(outlook.saving)}/mo:{' '}
              {fromTransactions
                ? [
                  `${signedWhole(fromTransactions.perMonth)} from take-home pay (income less spending, ${fromTransactions.months}-month average)`,
                  payroll ? `${moneyWhole(payroll.total)} payroll retirement, HSA and match (payslip of ${monthYear(payroll.asOf)})` : 'no payslip yet for payroll retirement (Savings tab)',
                  principal.amount < 0
                    ? `− ${moneyWhole(-principal.amount)} extra mortgage principal (it goes to home equity, which is left out)`
                    : principal.amount
                    ? `${moneyWhole(principal.amount)} ${principal.scheduled ? 'scheduled mortgage principal (extra principal is already in your transactions)' : `mortgage principal${setAside ? ` beyond the ${moneyWhole(setAside.perMonth)}/mo extra already set aside` : ''}`}`
                    : null,
                ].filter(Boolean).join(' + ').replace(' + − ', ' − ') + '.'
                : `today's trend less ${returns.mid}% growth, which counts any better return as saving. Add transactions and a payslip for a real figure.`}
            </p>
          </div>
        </form>
      )}

      {rows.length > 1 && (
        <>
          <ul className="flex flex-wrap gap-x-3 gap-y-1 mb-2 text-xs text-gray-600" aria-label="Legend">
            <li className="flex items-center gap-1"><span className="inline-block h-0.5 w-3" style={{ background: HISTORY_COLOR }} aria-hidden="true" />{seriesName}</li>
            <li className="flex items-center gap-1"><span className="inline-block w-3 border-t-2 border-dashed" style={{ borderColor: HISTORY_COLOR }} aria-hidden="true" />Realistic</li>
            {spread && <li className="flex items-center gap-1"><span className="inline-block h-2.5 w-3 rounded-sm" style={{ background: RANGE_COLOR, opacity: 0.6 }} aria-hidden="true" />Pessimistic to optimistic</li>}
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
                    ? [`${money(Number(value[0]))} to ${money(Number(value[1]))}`, 'Pessimistic to optimistic']
                    : [money(Number(value)), name === 'projected' ? 'Realistic' : seriesName])}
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
