import { useCallback, useEffect, useState } from 'react';
import { PiggyBank } from 'lucide-react';
import {
  Bar, BarChart, CartesianGrid, Legend, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts';
import {
  getMonthlySavingsRate, getYearSummary, grossSavingsRate, savingsPeriodMonths, SAVINGS_PERIODS, withCumulativeSavingsRate,
} from '../../db/features.js';
import type { SavingsPeriod } from '../../db/features.js';
import { getEmployerHsa, getFirstTransactionDate, getMatchRules, getPayslips, matchByMonth, payrollByMonth, withheldByMonth } from '../../db/payslips.js';
import { Empty, ErrorNote, Kpi, Loading, Section } from './ui';
import { money, moneyWhole, monthLabel, percent, todayIso, useDbData } from './shared';
import type { DbApi, MonthlySavings } from '../../types';

type Data = {
  series: MonthlySavings[]; yearIncome: number; yearSpent: number;
  payroll: Record<string, number>; match: Record<string, number>; withheld: Record<string, number>; withheldMissing: number;
};

const INCOME_COLOR = '#10B981';
const SPENT_COLOR = '#64748B';
const RATE_COLOR = '#93C5FD';
const CUMULATIVE_COLOR = '#1D4ED8';
const PAYROLL_COLOR = '#8b5cf6';
const MATCH_COLOR = '#C4B5FD';
const GROSS_COLOR = '#C4B5FD';
const GROSS_CUMULATIVE_COLOR = '#6D28D9';

const PERIOD_LABELS: Record<SavingsPeriod, string> = {
  '6m': '6M', ytd: 'YTD', '1y': '1Y', '2y': '2Y', '3y': '3Y', '5y': '5Y', all: 'All', custom: 'Custom',
};
const PERIOD_KEY = 'betterview.savingsRatePeriod';

type StoredPeriod = { period: SavingsPeriod; from: string; to: string };

const readStoredPeriod = (today: string): StoredPeriod => {
  const now = today.slice(0, 7);
  const fallback: StoredPeriod = { period: '1y', from: savingsPeriodMonths('1y', { today }).from, to: now };
  try {
    const saved = JSON.parse(localStorage.getItem(PERIOD_KEY) || 'null');
    if (saved && SAVINGS_PERIODS.includes(saved.period)) {
      return { period: saved.period, from: saved.from || fallback.from, to: saved.to || now };
    }
  } catch {
    // Ignore a bad or missing saved choice.
  }
  return fallback;
};

const periodTitle = (period: SavingsPeriod, from: string, to: string, months: number) => {
  if (period === 'ytd') return `${to.slice(0, 4)} so far`;
  if (period === 'all') return 'All time';
  if (period === 'custom') return from === to ? monthLabel(from, 'long') : `${monthLabel(from, 'long')} – ${monthLabel(to, 'long')}`;
  return `Last ${months} months`;
};

const rateTone = (rate: number | null) => (rate === null ? 'neutral' : rate < 0 ? 'bad' : rate >= 0.2 ? 'good' : 'neutral');

export default function SavingsRateSection() {
  const today = todayIso();
  const [choice, setChoice] = useState<StoredPeriod>(() => readStoredPeriod(today));
  const { period } = choice;
  const [withPayroll, setWithPayroll] = useState(true);
  const [withMatch, setWithMatch] = useState(true);
  useEffect(() => {
    try {
      localStorage.setItem(PERIOD_KEY, JSON.stringify(choice));
    } catch {
      // Remembering the choice is optional.
    }
  }, [choice]);
  const load = useCallback(async (db: DbApi): Promise<Data> => {
    const first = period === 'all' ? await getFirstTransactionDate(db) : null;
    const range = savingsPeriodMonths(period, { today, firstMonth: first?.slice(0, 7) ?? null, from: choice.from, to: choice.to });
    const [series, year, payslips, rules, employerHsa] = await Promise.all([
      getMonthlySavingsRate(db, { from: range.from, to: range.to }),
      getYearSummary(db, Number(today.slice(0, 4))),
      getPayslips(db),
      getMatchRules(db),
      getEmployerHsa(db),
    ]);
    const withheld = withheldByMonth(payslips);
    return {
      series, yearIncome: year.income, yearSpent: year.netSpent,
      payroll: payrollByMonth(payslips, rules, employerHsa), match: matchByMonth(payslips, rules, employerHsa), withheld: withheld.months, withheldMissing: withheld.missing,
    };
  }, [period, choice.from, choice.to, today]);
  const { data, isLoading, error } = useDbData(load, { series: [], yearIncome: 0, yearSpent: 0, payroll: {}, match: {}, withheld: {}, withheldMissing: 0 } as Data);

  // Payroll saving (retirement, HSA and match from payslips) never reaches the bank, so
  // it's added to both what came in and what was saved.
  const hasPayroll = Object.keys(data.payroll).length > 0;
  const counting = hasPayroll && withPayroll;
  // The match only matters when payroll saving counts. Left out, it's neither earned nor saved.
  const hasMatch = Object.keys(data.match).length > 0;
  const matchCounts = counting && withMatch;
  // Gross (on pay before taxes and deductions) is drawn alongside when payslips carry taxes.
  // Your own payroll saving is always part of gross pay; with "Count payroll saving" off it
  // counts as earned but not saved, so the gross rate is bank saving over gross pay.
  const hasGross = hasPayroll && Object.keys(data.withheld).length > 0;
  const rate = grossSavingsRate;
  const matchIn = (m: string) => data.match[m] ?? 0;
  const ownIn = (m: string) => (data.payroll[m] ?? 0) - matchIn(m);
  const payrollIn = (m: string) => (counting ? ownIn(m) + (matchCounts ? matchIn(m) : 0) : 0);
  const withheldIn = (m: string) => (data.withheld[m] ?? 0) + (counting ? 0 : ownIn(m));
  const series = withCumulativeSavingsRate(data.series.map((p) => {
    const payroll = payrollIn(p.month);
    // Split for the bars: what you put in from your pay, and the employer's match on top.
    const matchPart = matchCounts ? matchIn(p.month) : 0;
    return {
      ...p, payroll, ownPayroll: payroll - matchPart, matchPart,
      saved: p.saved + payroll, savingsRate: p.income > 0 ? rate(p.income, p.spent, payroll) : null,
    };
  }));
  const grossSeries = hasGross
    ? withCumulativeSavingsRate(data.series.map((p) => {
      const payroll = payrollIn(p.month);
      const withheld = withheldIn(p.month);
      return { ...p, payroll, withheld, savingsRate: p.income > 0 ? rate(p.income, p.spent, payroll, withheld) : null };
    }))
    : [];
  const year = today.slice(0, 4);
  const yearMonths = [...new Set([...Object.keys(data.payroll), ...Object.keys(data.withheld)])].filter((m) => m.startsWith(year));
  const sumYear = (fn: (m: string) => number) => yearMonths.reduce((sum, m) => sum + fn(m), 0);
  const yearPayroll = sumYear(payrollIn);
  const yearRate = data.yearIncome > 0 ? rate(data.yearIncome, data.yearSpent, yearPayroll) : null;
  const yearGross = hasGross && data.yearIncome > 0 ? rate(data.yearIncome, data.yearSpent, yearPayroll, sumYear(withheldIn)) : null;

  const current = series[series.length - 1];
  const first = series[0];
  const months = series.length;
  const endsThisMonth = !current || current.month === today.slice(0, 7);
  const rangeTitle = first && current ? periodTitle(period, first.month, current.month, months) : '';
  const totals = series.reduce(
    (acc, p) => ({ income: acc.income + p.income, spent: acc.spent + p.spent, payroll: acc.payroll + p.payroll }),
    { income: 0, spent: 0, payroll: 0 },
  );
  const totalMatch = series.reduce((sum, p) => sum + p.matchPart, 0);
  const rangeRate = totals.income > 0 ? rate(totals.income, totals.spent, totals.payroll) : null;
  const grossCurrent = grossSeries[grossSeries.length - 1];
  const grossNote = (value: number | null | undefined) => (hasGross ? `${percent(value ?? null)} of gross` : '');
  const withGross = (hint: string, value: number | null | undefined) => (hasGross ? `${hint} · ${grossNote(value)}` : hint);
  const pct = (v: number | null | undefined) => (v === null || v === undefined ? null : Math.round(v * 1000) / 10);
  const hasData = series.some((p) => p.income > 0 || p.spent > 0);
  const chartData = series.map((p, i) => ({
    ...p,
    label: monthLabel(p.month),
    ratePct: pct(p.savingsRate),
    cumulativePct: pct(p.cumulativeRate),
    grossPct: pct(grossSeries[i]?.savingsRate),
    grossCumulativePct: pct(grossSeries[i]?.cumulativeRate),
  }));
  const pickPeriod = (next: SavingsPeriod) => setChoice((prev) => {
    if (next !== 'custom' || prev.period === 'custom' || !first || !current) return { ...prev, period: next };
    // Custom starts from whatever is on screen, so it's a tweak rather than a blank form.
    return { ...prev, period: next, from: first.month, to: current.month };
  });

  return (
    <Section
      id="savings-rate"
      icon={PiggyBank}
      title="Savings rate"
      description={counting
        ? `Share of take-home pay plus payroll saving (retirement and HSA${matchCounts ? ', plus the employer match and HSA deposit' : ''} from your payslips) left after spending.`
        : 'Share of income left after spending. Uses the same income and spending rules as Analytics.'}
      action={(
        <div className="flex flex-wrap items-center justify-end gap-2">
        {hasPayroll && (
          <label className="inline-flex items-center gap-1.5 text-xs text-gray-600">
            <input type="checkbox" checked={withPayroll} onChange={(e) => setWithPayroll(e.target.checked)} />
            Count payroll saving
          </label>
        )}
        {hasPayroll && hasMatch && (
          <label className={`inline-flex items-center gap-1.5 text-xs ${counting ? 'text-gray-600' : 'text-gray-400'}`}>
            <input type="checkbox" checked={withMatch && counting} disabled={!counting} onChange={(e) => setWithMatch(e.target.checked)} />
            Include employer match & HSA
          </label>
        )}
        <div className="inline-flex bg-gray-100 p-1 rounded-lg" role="group" aria-label="Period shown">
          {SAVINGS_PERIODS.map((p) => (
            <button
              key={p}
              type="button"
              onClick={() => pickPeriod(p)}
              aria-pressed={period === p}
              className={`px-2 py-1.5 text-sm font-medium rounded-md whitespace-nowrap ${period === p ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-500 hover:text-gray-700'}`}
            >
              {PERIOD_LABELS[p]}
            </button>
          ))}
        </div>
        {period === 'custom' && (
          <div className="inline-flex items-center gap-1.5 text-xs text-gray-600">
            <label className="sr-only" htmlFor="savings-from">From</label>
            <input
              id="savings-from"
              type="month"
              placeholder="YYYY-MM"
              value={choice.from}
              max={today.slice(0, 7)}
              onChange={(e) => e.target.value && setChoice((prev) => ({ ...prev, from: e.target.value }))}
              className="px-2 py-1 border border-gray-200 rounded-md text-sm bg-white"
            />
            <span>to</span>
            <label className="sr-only" htmlFor="savings-to">To</label>
            <input
              id="savings-to"
              type="month"
              placeholder="YYYY-MM"
              value={choice.to}
              max={today.slice(0, 7)}
              onChange={(e) => e.target.value && setChoice((prev) => ({ ...prev, to: e.target.value }))}
              className="px-2 py-1 border border-gray-200 rounded-md text-sm bg-white"
            />
          </div>
        )}
        </div>
      )}
    >
      <ErrorNote message={error} />
      {isLoading && data.series.length === 0 ? (
        <Loading />
      ) : !hasData ? (
        <Empty>No income or spending in this period yet.</Empty>
      ) : (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 mb-5">
            <Kpi
              label={endsThisMonth ? 'This month' : monthLabel(current?.month ?? today.slice(0, 7), 'long')}
              value={percent(current?.savingsRate ?? null)}
              tone={rateTone(current?.savingsRate ?? null)}
              hint={current ? withGross(`${moneyWhole(current.saved)} saved${endsThisMonth ? ' so far' : ''}`, grossCurrent?.savingsRate) : undefined}
            />
            <Kpi
              label={`${year} so far`}
              value={percent(yearRate)}
              tone={rateTone(yearRate)}
              hint={withGross(`${moneyWhole(data.yearIncome - data.yearSpent + yearPayroll)} saved`, yearGross)}
            />
            <Kpi
              label={rangeTitle}
              value={percent(rangeRate)}
              tone={rateTone(rangeRate)}
              hint={withGross(`${moneyWhole(totals.income - totals.spent + totals.payroll)} saved${counting ? `, ${moneyWhole(totals.payroll)} of it through payroll${matchCounts && totalMatch > 0 ? `, ${moneyWhole(totalMatch)} of that from your employer` : ''}` : ''}`, grossCurrent?.cumulativeRate)}
            />
          </div>

          <h3 className="text-sm font-semibold text-gray-700 mb-2">Income and spending</h3>
          <div className="h-56 sm:h-64 -ml-2">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartData} barGap={2} margin={{ top: 4, right: 8, bottom: 0, left: 0 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#E5E7EB" />
                <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#6B7280' }} tickLine={false} axisLine={false} interval="preserveStartEnd" minTickGap={8} />
                <YAxis tickFormatter={(v) => moneyWhole(v)} tick={{ fontSize: 11, fill: '#6B7280' }} tickLine={false} axisLine={false} width={64} />
                <Tooltip formatter={(value, name) => [money(Number(value)), name]} cursor={{ fill: '#F3F4F6' }} />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <Bar dataKey="income" name={counting ? 'Take-home income' : 'Income'} stackId="in" fill={INCOME_COLOR} radius={counting ? undefined : [4, 4, 0, 0]} maxBarSize={24} />
                {counting && <Bar dataKey="ownPayroll" name="Your payroll saving" stackId="in" fill={PAYROLL_COLOR} radius={matchCounts ? undefined : [4, 4, 0, 0]} maxBarSize={24} />}
                {matchCounts && <Bar dataKey="matchPart" name="Employer match & HSA" stackId="in" fill={MATCH_COLOR} radius={[4, 4, 0, 0]} maxBarSize={24} />}
                <Bar dataKey="spent" name="Spending" fill={SPENT_COLOR} radius={[4, 4, 0, 0]} maxBarSize={24} />
              </BarChart>
            </ResponsiveContainer>
          </div>

          <h3 className="text-sm font-semibold text-gray-700 mt-5 mb-2">Savings rate: each month and cumulative</h3>
          <div className="h-44 sm:h-52 -ml-2">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={chartData} margin={{ top: 4, right: 8, bottom: 0, left: 0 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#E5E7EB" />
                <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#6B7280' }} tickLine={false} axisLine={false} interval="preserveStartEnd" minTickGap={8} />
                <YAxis tickFormatter={(v) => `${v}%`} tick={{ fontSize: 11, fill: '#6B7280' }} tickLine={false} axisLine={false} width={48} />
                <ReferenceLine y={0} stroke="#9CA3AF" />
                <Tooltip formatter={(value, name) => [value === null || value === undefined ? '—' : `${value}%`, name]} />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <Line type="monotone" dataKey="ratePct" name={hasGross ? 'Take-home, that month' : 'That month'} stroke={RATE_COLOR} strokeWidth={1.5} dot={months <= 24 ? { r: 2.5 } : false} activeDot={{ r: 4 }} connectNulls={false} />
                <Line type="monotone" dataKey="cumulativePct" name={hasGross ? 'Take-home, cumulative' : 'Cumulative'} stroke={CUMULATIVE_COLOR} strokeWidth={2.5} dot={false} activeDot={{ r: 5 }} connectNulls />
                {hasGross && <Line type="monotone" dataKey="grossPct" name="Gross, that month" stroke={GROSS_COLOR} strokeWidth={1.5} strokeDasharray="4 3" dot={false} activeDot={{ r: 4 }} connectNulls={false} />}
                {hasGross && <Line type="monotone" dataKey="grossCumulativePct" name="Gross, cumulative" stroke={GROSS_CUMULATIVE_COLOR} strokeWidth={2.5} dot={false} activeDot={{ r: 5 }} connectNulls />}
              </LineChart>
            </ResponsiveContainer>
          </div>
          <p className="text-xs text-gray-500 mt-2">
            Cumulative is everything saved since {first ? monthLabel(first.month, 'long') : 'the start'} over everything that came in, so it settles where single months swing. Its last point is the period figure above. Months with no income have no monthly rate.
            {hasGross && ` Gross is on pay before taxes and deductions${matchCounts ? ", plus the employer's match and HSA deposit" : ''}: it adds back what payslips took out${counting ? '' : ', with payroll saving counted as pay but not as saved'}; income that never shows on a payslip counts as it reached the bank.`}
            {hasGross && data.withheldMissing > 0 && ` ${data.withheldMissing} payslip${data.withheldMissing === 1 ? ' was' : 's were'} saved before taxes were kept, so ${data.withheldMissing === 1 ? 'its' : 'their'} taxes are missing here; re-import payslips.txt to fill them in.`}
          </p>
        </>
      )}
    </Section>
  );
}
