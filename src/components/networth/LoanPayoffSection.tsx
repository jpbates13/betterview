import { useCallback, useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import { Home } from 'lucide-react';
import { Area, CartesianGrid, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { getLoanOrigin, getLoanRate, setLoanOrigin, setLoanRate } from '../../db/netWorth.js';
import { amortize, loanSchedule, loanSeries, project, trendPerMonth } from '../../db/netWorthSeries.js';
import { ErrorNote, Kpi, Section } from '../planning/ui';
import {
  errorMessage, inputClass, money, moneyWhole, secondaryButtonClass, useDbData, useMutation,
} from '../planning/shared';
import type { LoanOrigin } from '../../db/netWorth.js';
import type { DbApi, NetWorthWithOutside } from '../../types';
import { yearTicks } from './chartTicks';

const OWED_COLOR = '#f2a600';
const SCHEDULE_COLOR = '#6B7280';
const TOOLTIP_NAMES: Record<string, string> = { projected: 'At this pace', schedule: 'Original schedule', early: 'Owed (start of loan)' };
const addMonthsIso = (iso: string, months: number) => {
  const [y, m] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1 + months, 1)).toISOString().slice(0, 10);
};
const toTime = (iso: string) => Date.parse(`${iso}T00:00:00Z`);
const monthYear = (iso: string) => new Date(toTime(iso)).toLocaleDateString(undefined, { month: 'short', year: 'numeric', timeZone: 'UTC' });
const yearsAndMonths = (from: string, to: string) => {
  const [fy, fm] = from.split('-').map(Number);
  const [ty, tm] = to.split('-').map(Number);
  const months = Math.max(0, (ty - fy) * 12 + (tm - fm));
  const y = Math.floor(months / 12);
  const m = months % 12;
  return { months, text: [y && `${y} year${y === 1 ? '' : 's'}`, m && `${m} month${m === 1 ? '' : 's'}`].filter(Boolean).join(' ') || 'under a month' };
};
type Draft = { rate: string; amount: string; date: string; term: string };
type Row = { time: number; owed?: number; projected?: number; early?: number; schedule?: number };
const compact = (value: number) => (Math.abs(value) >= 1e3 ? `$${Math.round(value / 1e3)}K` : `$${Math.round(value)}`);

/** What's left on your loans, how fast it's going down, and roughly when it's paid off. */
export default function LoanPayoffSection({ history }: { history: NetWorthWithOutside[] }) {
  const load = useCallback(async (db: DbApi) => ({ rate: await getLoanRate(db), origin: await getLoanOrigin(db) }), []);
  const { data: { rate, origin } } = useDbData(load, { rate: null as number | null, origin: null as LoanOrigin | null });
  const mutate = useMutation();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState('');
  const saved: Draft = { rate: rate === null ? '' : String(rate), amount: origin ? String(origin.amount) : '', date: origin?.date ?? '', term: origin?.termYears ? String(origin.termYears) : '' };
  const fields = draft ?? saved;
  const edit = (change: Partial<Draft>) => setDraft({ ...fields, ...change });

  const owed = useMemo(() => loanSeries(history), [history]);
  const latest = owed[owed.length - 1];
  const pace = useMemo(() => trendPerMonth(owed), [owed]);
  // With where the loan started and its rate, the original schedule to compare against.
  const schedule = useMemo(() => (origin && rate !== null && latest
    ? loanSchedule({
      originDate: origin.date, amount: origin.amount, ratePct: rate, asOf: latest.date, balance: latest.value,
      termMonths: origin.termYears ? origin.termYears * 12 : null,
    })
    : null), [origin, rate, latest]);
  // With the rate, the payment that gives today's paydown (never less than the scheduled
  // payment, when the schedule is known) runs on schedule; without it, a straight line.
  const payoff = useMemo(() => {
    if (!latest || pace === null || pace >= 0) return null;
    if (rate !== null) {
      const scheduledPrincipal = schedule ? schedule.payment - (latest.value * rate) / 1200 : 0;
      return amortize({ from: latest.date, balance: latest.value, ratePct: rate, principalPerMonth: Math.max(-pace, scheduledPrincipal) });
    }
    return project({ from: latest.date, value: latest.value, perMonth: pace, target: 0, months: 600 });
  }, [latest, pace, rate, schedule]);

  const saveRate = async (event: FormEvent) => {
    event.preventDefault();
    try {
      const next = draft ?? saved;
      await mutate(async (db) => {
        await setLoanRate(db, next.rate);
        await setLoanOrigin(db, { date: next.date, amount: next.amount, termYears: next.term });
      });
      setDraft(null);
      setError('');
    } catch (err) {
      setError(errorMessage(err, 'Could not save the loan details.'));
    }
  };

  const rows = useMemo(() => {
    const byTime = new Map<number, Row>();
    const put = (date: string, values: Omit<Row, 'time'>) => {
      const time = toTime(date);
      byTime.set(time, { ...byTime.get(time), time, ...values });
    };
    owed.forEach((p) => put(p.date, { owed: p.value }));
    if (schedule) schedule.points.forEach((p) => put(p.date, { schedule: p.value }));
    else if (origin && owed.length > 0 && origin.date < owed[0].date) {
      // From the loan's start to the first snapshot, only the two ends are known.
      put(origin.date, { early: origin.amount });
      put(owed[0].date, { early: owed[0].value });
    }
    if (payoff?.reached && latest) {
      put(latest.date, { projected: latest.value });
      payoff.points.forEach((p) => put(p.date, { projected: Math.max(0, p.value) }));
    }
    return [...byTime.values()].sort((a, b) => a.time - b.time);
  }, [owed, payoff, latest, origin, schedule]);

  if (!latest || owed.length < 2) return null;
  const yearAgo = owed.find((p) => toTime(p.date) >= toTime(latest.date) - 365 * 86_400_000) ?? owed[0];
  const paidDown = yearAgo.value - latest.value;
  const ticks = yearTicks(rows);
  const age = origin ? yearsAndMonths(origin.date, latest.date) : null;
  const paidShare = origin ? Math.max(0, Math.min(1, (origin.amount - latest.value) / origin.amount)) : null;
  const avgPerMonth = origin && age && age.months > 0 ? (origin.amount - latest.value) / age.months : null;

  return (
    <Section
      icon={Home}
      title="Loan payoff"
      description="Mortgage and other loans across your Fidelity snapshots, and when they'd be paid off at the last year's pace of paydown."
    >
      <ErrorNote message={error} />
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mb-3">
        <Kpi label="Owed" value={moneyWhole(latest.value)} hint={latest.accounts.map((a) => a.name).join(', ')} />
        <Kpi
          label="Paid down"
          value={moneyWhole(Math.max(0, paidDown))}
          hint={`since ${monthYear(yearAgo.date)}${pace !== null ? ` · ${moneyWhole(Math.abs(pace))}/mo` : ''}`}
          tone={paidDown > 0 ? 'good' : 'neutral'}
        />
        <Kpi
          label="Paid off by"
          value={payoff?.reached ? monthYear(payoff.reached) : '—'}
          hint={!payoff ? 'Not going down yet' : rate !== null
            ? `At ${rate}%, paying about ${moneyWhole((payoff as { payment?: number }).payment ?? 0)}/mo${schedule ? ` · scheduled ${monthYear(schedule.payoffDate)}` : ''}`
            : 'Straight line, so a late estimate'}
        />
      </div>
      {origin && paidShare !== null && age && (
        <div className="mb-3">
          <div className="flex items-baseline justify-between text-sm mb-1">
            <span className="font-medium text-gray-900">Original balance: {moneyWhole(origin.amount)}</span>
            <span className="tabular-nums text-gray-600">{Math.round(paidShare * 100)}% paid</span>
          </div>
          <div className="h-2 rounded-full bg-gray-100 overflow-hidden" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(paidShare * 100)}>
            <div className="h-full rounded-full" style={{ width: `${paidShare * 100}%`, background: OWED_COLOR }} />
          </div>
          <p className="text-sm text-gray-700 mt-1">
            {moneyWhole(Math.max(0, origin.amount - latest.value))} paid off since {monthYear(origin.date)}, {age.text} ago
            {avgPerMonth !== null && avgPerMonth > 0 ? `, about ${moneyWhole(avgPerMonth)}/mo on average.` : '.'}
          </p>
          {schedule && (
            <p className="text-sm text-gray-700">
              {schedule.guessed ? `Looks like a ${schedule.termMonths / 12}-year loan` : `A ${schedule.termMonths / 12}-year loan`}
              {` at ${rate}%: ${moneyWhole(schedule.payment)}/mo toward principal and interest, paid off ${monthYear(schedule.payoffDate)} on schedule. `}
              {Math.abs(schedule.ahead) < 500
                ? 'You\'re right on schedule.'
                : schedule.ahead > 0
                  ? `You're ${moneyWhole(schedule.ahead)} ahead of it, about ${yearsAndMonths('2000-01-01', addMonthsIso('2000-01-01', schedule.monthsAhead)).text} of payments.`
                  : `You're ${moneyWhole(-schedule.ahead)} behind it.`}
              {schedule.guessed && ' Add the term if that\'s not right.'}
            </p>
          )}
        </div>
      )}
      <form onSubmit={saveRate} className="flex flex-wrap items-end gap-2 mb-3 text-sm">
        <label className="text-gray-700 space-y-1 w-28">
          <span className="block text-xs font-medium text-gray-600">Interest rate (%)</span>
          <input className={inputClass} inputMode="decimal" value={fields.rate} onChange={(e) => edit({ rate: e.target.value })} placeholder="6.25" />
        </label>
        <label className="text-gray-700 space-y-1 w-36">
          <span className="block text-xs font-medium text-gray-600">Original balance</span>
          <input className={inputClass} inputMode="decimal" value={fields.amount} onChange={(e) => edit({ amount: e.target.value })} placeholder="300000" />
        </label>
        <label className="text-gray-700 space-y-1 w-40">
          <span className="block text-xs font-medium text-gray-600">Loan start date</span>
          <input className={inputClass} type="date" value={fields.date} onChange={(e) => edit({ date: e.target.value })} />
        </label>
        <label className="text-gray-700 space-y-1 w-24">
          <span className="block text-xs font-medium text-gray-600">Term (years)</span>
          <input className={inputClass} inputMode="numeric" value={fields.term} onChange={(e) => edit({ term: e.target.value })} placeholder={schedule?.guessed ? String(schedule.termMonths / 12) : '30'} />
        </label>
        {draft !== null && (
          <>
            <button type="submit" className={secondaryButtonClass}>Save</button>
            <button type="button" className={secondaryButtonClass} onClick={() => { setDraft(null); setError(''); }}>Cancel</button>
          </>
        )}
        <p className="text-xs text-gray-500 pb-2 basis-full">
          {rate === null
            ? 'Add the rate to follow the loan\'s schedule, where more of each payment goes to principal over time.'
            : origin
              ? 'The projection pays at least the scheduled payment, or more if you\'ve been paying it down faster.'
              : 'Follows the loan\'s schedule: the payment that gives your current paydown at this rate. Add the original balance and start date to compare with the original schedule.'}
        </p>
      </form>
      <ul className="flex flex-wrap gap-x-3 gap-y-1 mb-2 text-xs text-gray-600" aria-label="Legend">
        <li className="flex items-center gap-1"><span className="inline-block h-0.5 w-3" style={{ background: OWED_COLOR }} aria-hidden="true" />Owed</li>
        {payoff?.reached && <li className="flex items-center gap-1"><span className="inline-block w-3 border-t-2 border-dashed" style={{ borderColor: OWED_COLOR }} aria-hidden="true" />At this pace</li>}
        {schedule && <li className="flex items-center gap-1"><span className="inline-block w-3 border-t-2 border-dotted" style={{ borderColor: SCHEDULE_COLOR }} aria-hidden="true" />Original schedule</li>}
      </ul>
      <div className="h-48 -ml-2">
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
            <YAxis tickFormatter={(v) => compact(Number(v))} tick={{ fontSize: 11, fill: '#6B7280' }} tickLine={false} axisLine={false} width={52} domain={[0, 'auto']} />
            <Tooltip
              formatter={(value, name) => [money(Number(value)), TOOLTIP_NAMES[String(name)] ?? 'Owed']}
              labelFormatter={(t) => monthYear(new Date(Number(t)).toISOString().slice(0, 10))}
            />
            <Area dataKey="owed" stroke={OWED_COLOR} strokeWidth={2} fill={OWED_COLOR} fillOpacity={0.15} isAnimationActive={false} connectNulls />
            <Line dataKey="schedule" stroke={SCHEDULE_COLOR} strokeWidth={1.5} strokeDasharray="2 3" dot={false} isAnimationActive={false} connectNulls />
            <Line dataKey="early" stroke={SCHEDULE_COLOR} strokeWidth={1.5} strokeDasharray="2 4" dot={{ r: 3, fill: SCHEDULE_COLOR, stroke: SCHEDULE_COLOR }} activeDot={false} isAnimationActive={false} connectNulls />
            <Line dataKey="projected" stroke={OWED_COLOR} strokeWidth={2} strokeDasharray="5 5" dot={false} isAnimationActive={false} connectNulls />
          </ComposedChart>
        </ResponsiveContainer>
      </div>
    </Section>
  );
}
