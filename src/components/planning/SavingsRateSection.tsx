import { useCallback, useState } from 'react';
import { PiggyBank } from 'lucide-react';
import {
  Bar, BarChart, CartesianGrid, Legend, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts';
import { getMonthlySavingsRate, getYearSummary } from '../../db/features.js';
import { getMatchRules, getPayslips, payrollByMonth } from '../../db/payslips.js';
import { Empty, ErrorNote, Kpi, Loading, Section } from './ui';
import { money, moneyWhole, monthLabel, percent, todayIso, useDbData } from './shared';
import type { DbApi, MonthlySavings } from '../../types';

type Data = { series: MonthlySavings[]; yearIncome: number; yearSpent: number; payroll: Record<string, number> };

const INCOME_COLOR = '#10B981';
const SPENT_COLOR = '#64748B';
const RATE_COLOR = '#2563EB';
const PAYROLL_COLOR = '#8b5cf6';

const RANGES = [6, 12, 24] as const;

const rateTone = (rate: number | null) => (rate === null ? 'neutral' : rate < 0 ? 'bad' : rate >= 0.2 ? 'good' : 'neutral');

export default function SavingsRateSection() {
  const today = todayIso();
  const [months, setMonths] = useState<number>(12);
  const [withPayroll, setWithPayroll] = useState(true);
  const load = useCallback(async (db: DbApi): Promise<Data> => {
    const [series, year, payslips, rules] = await Promise.all([
      getMonthlySavingsRate(db, { months, today }),
      getYearSummary(db, Number(today.slice(0, 4))),
      getPayslips(db),
      getMatchRules(db),
    ]);
    return { series, yearIncome: year.income, yearSpent: year.netSpent, payroll: payrollByMonth(payslips, rules) };
  }, [months, today]);
  const { data, isLoading, error } = useDbData(load, { series: [], yearIncome: 0, yearSpent: 0, payroll: {} } as Data);

  // Payroll saving (retirement, HSA and match from payslips) never reaches the bank, so
  // it's added to both what came in and what was saved.
  const hasPayroll = Object.keys(data.payroll).length > 0;
  const counting = hasPayroll && withPayroll;
  const payrollIn = (month: string) => (counting ? data.payroll[month] ?? 0 : 0);
  const rate = (income: number, spent: number, payroll: number) => (income + payroll > 0 ? (income + payroll - spent) / (income + payroll) : null);
  const series = data.series.map((p) => {
    const payroll = payrollIn(p.month);
    return { ...p, payroll, saved: p.saved + payroll, savingsRate: p.income > 0 ? rate(p.income, p.spent, payroll) : null };
  });
  const year = today.slice(0, 4);
  const yearPayroll = counting ? Object.entries(data.payroll).filter(([m]) => m.startsWith(year)).reduce((sum, [, v]) => sum + v, 0) : 0;
  const yearRate = data.yearIncome > 0 ? rate(data.yearIncome, data.yearSpent, yearPayroll) : null;

  const current = series[series.length - 1];
  const totals = series.reduce((acc, p) => ({ income: acc.income + p.income, spent: acc.spent + p.spent, payroll: acc.payroll + p.payroll }), { income: 0, spent: 0, payroll: 0 });
  const rangeRate = totals.income > 0 ? rate(totals.income, totals.spent, totals.payroll) : null;
  const hasData = series.some((p) => p.income > 0 || p.spent > 0);
  const chartData = series.map((p) => ({
    ...p,
    label: monthLabel(p.month),
    ratePct: p.savingsRate === null ? null : Math.round(p.savingsRate * 1000) / 10,
  }));

  return (
    <Section
      icon={PiggyBank}
      title="Savings rate"
      description={counting
        ? 'Share of take-home pay plus payroll saving (retirement, HSA and match from your payslips) left after spending.'
        : 'Share of income left after spending. Uses the same income and spending rules as Analytics.'}
      action={(
        <div className="flex flex-wrap items-center justify-end gap-2">
        {hasPayroll && (
          <label className="inline-flex items-center gap-1.5 text-xs text-gray-600">
            <input type="checkbox" checked={withPayroll} onChange={(e) => setWithPayroll(e.target.checked)} />
            Count payroll saving
          </label>
        )}
        <div className="inline-flex bg-gray-100 p-1 rounded-lg" role="group" aria-label="Months shown">
          {RANGES.map((n) => (
            <button
              key={n}
              type="button"
              onClick={() => setMonths(n)}
              aria-pressed={months === n}
              className={`px-3 py-1.5 text-sm font-medium rounded-md ${months === n ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-500 hover:text-gray-700'}`}
            >
              {n}m
            </button>
          ))}
        </div>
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
              label="This month"
              value={percent(current?.savingsRate ?? null)}
              tone={rateTone(current?.savingsRate ?? null)}
              hint={current ? `${moneyWhole(current.saved)} saved so far` : undefined}
            />
            <Kpi
              label={`${year} so far`}
              value={percent(yearRate)}
              tone={rateTone(yearRate)}
              hint={`${moneyWhole(data.yearIncome - data.yearSpent + yearPayroll)} saved`}
            />
            <Kpi
              label={`Last ${months} months`}
              value={percent(rangeRate)}
              tone={rateTone(rangeRate)}
              hint={`${moneyWhole(totals.income - totals.spent + totals.payroll)} saved${counting ? `, ${moneyWhole(totals.payroll)} of it through payroll` : ''}`}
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
                {counting && <Bar dataKey="payroll" name="Payroll saving" stackId="in" fill={PAYROLL_COLOR} radius={[4, 4, 0, 0]} maxBarSize={24} />}
                <Bar dataKey="spent" name="Spending" fill={SPENT_COLOR} radius={[4, 4, 0, 0]} maxBarSize={24} />
              </BarChart>
            </ResponsiveContainer>
          </div>

          <h3 className="text-sm font-semibold text-gray-700 mt-5 mb-2">Savings rate by month</h3>
          <div className="h-44 sm:h-52 -ml-2">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={chartData} margin={{ top: 4, right: 8, bottom: 0, left: 0 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#E5E7EB" />
                <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#6B7280' }} tickLine={false} axisLine={false} interval="preserveStartEnd" minTickGap={8} />
                <YAxis tickFormatter={(v) => `${v}%`} tick={{ fontSize: 11, fill: '#6B7280' }} tickLine={false} axisLine={false} width={48} />
                <ReferenceLine y={0} stroke="#9CA3AF" />
                <Tooltip formatter={(value) => [`${value}%`, 'Savings rate']} />
                <Line type="monotone" dataKey="ratePct" name="Savings rate" stroke={RATE_COLOR} strokeWidth={2} dot={{ r: 3 }} activeDot={{ r: 5 }} connectNulls={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
          <p className="text-xs text-gray-500 mt-2">Months with no income have no savings rate.</p>
        </>
      )}
    </Section>
  );
}
