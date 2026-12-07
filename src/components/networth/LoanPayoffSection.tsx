import { useCallback, useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import { Home } from 'lucide-react';
import { Area, CartesianGrid, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { getLoanRate, setLoanRate } from '../../db/netWorth.js';
import { amortize, loanSeries, project, trendPerMonth } from '../../db/netWorthSeries.js';
import { ErrorNote, Kpi, Section } from '../planning/ui';
import {
  errorMessage, inputClass, money, moneyWhole, secondaryButtonClass, useDbData, useMutation,
} from '../planning/shared';
import type { DbApi, NetWorthWithOutside } from '../../types';
import { yearTicks } from './chartTicks';

const OWED_COLOR = '#f2a600';
const toTime = (iso: string) => Date.parse(`${iso}T00:00:00Z`);
const monthYear = (iso: string) => new Date(toTime(iso)).toLocaleDateString(undefined, { month: 'short', year: 'numeric', timeZone: 'UTC' });
const compact = (value: number) => (Math.abs(value) >= 1e3 ? `$${Math.round(value / 1e3)}K` : `$${Math.round(value)}`);

/** What's left on your loans, how fast it's going down, and roughly when it's paid off. */
export default function LoanPayoffSection({ history }: { history: NetWorthWithOutside[] }) {
  const loadRate = useCallback((db: DbApi) => getLoanRate(db), []);
  const { data: rate } = useDbData(loadRate, null as number | null);
  const mutate = useMutation();
  const [rateText, setRateText] = useState<string | null>(null);
  const [error, setError] = useState('');

  const owed = useMemo(() => loanSeries(history), [history]);
  const latest = owed[owed.length - 1];
  const pace = useMemo(() => trendPerMonth(owed), [owed]);
  // With the rate, the payment that gives today's paydown runs on schedule; without it, a straight line.
  const payoff = useMemo(() => {
    if (!latest || pace === null || pace >= 0) return null;
    if (rate !== null) return amortize({ from: latest.date, balance: latest.value, ratePct: rate, principalPerMonth: -pace });
    return project({ from: latest.date, value: latest.value, perMonth: pace, target: 0, months: 600 });
  }, [latest, pace, rate]);

  const saveRate = async (event: FormEvent) => {
    event.preventDefault();
    try {
      await mutate((db) => setLoanRate(db, rateText ?? ''));
      setRateText(null);
      setError('');
    } catch (err) {
      setError(errorMessage(err, 'Could not save the rate.'));
    }
  };
  const rows = useMemo(() => {
    const past = owed.map((p) => ({ time: toTime(p.date), owed: p.value as number | undefined, projected: undefined as number | undefined }));
    if (!payoff?.reached || past.length === 0) return past;
    past[past.length - 1].projected = latest.value;
    const ahead = payoff.points.map((p) => ({ time: toTime(p.date), owed: undefined, projected: Math.max(0, p.value) }));
    return [...past, ...ahead];
  }, [owed, payoff, latest]);

  if (!latest || owed.length < 2) return null;
  const yearAgo = owed.find((p) => toTime(p.date) >= toTime(latest.date) - 365 * 86_400_000) ?? owed[0];
  const paidDown = yearAgo.value - latest.value;
  const ticks = yearTicks(rows);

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
          hint={!payoff ? 'Not going down yet' : rate !== null ? `At ${rate}%, paying about ${moneyWhole((payoff as { payment?: number }).payment ?? 0)}/mo` : 'Straight line, so a late estimate'}
        />
      </div>
      <form onSubmit={saveRate} className="flex flex-wrap items-end gap-2 mb-3 text-sm">
        <label className="text-gray-700 space-y-1 w-32">
          <span className="block text-xs font-medium text-gray-600">Interest rate (%)</span>
          <input
            className={inputClass}
            inputMode="decimal"
            value={rateText ?? (rate === null ? '' : String(rate))}
            onChange={(e) => setRateText(e.target.value)}
            placeholder="6.25"
          />
        </label>
        {rateText !== null && <button type="submit" className={secondaryButtonClass}>Save rate</button>}
        <p className="text-xs text-gray-500 pb-2 flex-1 min-w-48">
          {rate === null
            ? 'Add the rate to follow the loan\'s schedule, where more of each payment goes to principal over time.'
            : 'Follows the loan\'s schedule: the payment that gives your current paydown at this rate.'}
        </p>
      </form>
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
              formatter={(value, name) => [money(Number(value)), name === 'projected' ? 'At this pace' : 'Owed']}
              labelFormatter={(t) => monthYear(new Date(Number(t)).toISOString().slice(0, 10))}
            />
            <Area dataKey="owed" stroke={OWED_COLOR} strokeWidth={2} fill={OWED_COLOR} fillOpacity={0.15} isAnimationActive={false} connectNulls />
            <Line dataKey="projected" stroke={OWED_COLOR} strokeWidth={2} strokeDasharray="5 5" dot={false} isAnimationActive={false} connectNulls />
          </ComposedChart>
        </ResponsiveContainer>
      </div>
    </Section>
  );
}
