import { useCallback, useMemo, useState } from 'react';
import { Bar, CartesianGrid, ComposedChart, Line, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { getMonthlySavingsRate } from '../../db/features.js';
import { getEmployerHsa, getMatchRules, getPayslips, payrollByMonth } from '../../db/payslips.js';
import { monthlyChanges, yearSummaries } from '../../db/netWorthSeries.js';
import type { MonthChange } from '../../db/netWorthSeries.js';
import { Empty, ErrorNote, Kpi, Section } from '../planning/ui';
import { money, moneyWhole, monthLabel, percent, todayIso, useDbData } from '../planning/shared';
import type { DbApi, MonthlySavings, NetWorthWithOutside } from '../../types';

const SAVED_COLOR = '#00b894';
const GROWTH_COLOR = '#257de0';
const PAYROLL_COLOR = '#8b5cf6';
const CHANGE_COLOR = '#1F2937';
const UNSPLIT_COLOR = '#CBD5E1';
const SPANS = [12, 24, 60] as const;

const signed = (value: number, format = moneyWhole) => `${value >= 0 ? '+' : '−'}${format(Math.abs(value))}`;
const compact = (value: number) => {
  const abs = Math.abs(value);
  const sign = value < 0 ? '−' : '';
  return abs >= 1e3 ? `${sign}$${Math.round(abs / 1e3)}K` : `${sign}$${Math.round(abs)}`;
};
const monthsBetween = (from: string, to: string) => {
  const [fy, fm] = from.split('-').map(Number);
  const [ty, tm] = to.split('-').map(Number);
  return (ty - fy) * 12 + (tm - fm) + 1;
};

function MonthTooltip({ active, payload }: { active?: boolean; payload?: { payload: MonthChange }[] }) {
  const m = active ? payload?.[0]?.payload : undefined;
  if (!m) return null;
  return (
    <div className="rounded-lg border border-gray-200 bg-white px-3 py-2 text-xs shadow-md space-y-0.5 tabular-nums">
      <p className="font-medium text-gray-900">{monthLabel(m.month, 'long')}</p>
      <p className="font-semibold text-gray-900">Net worth {signed(m.change, money)}</p>
      {m.saved !== null && <p className="text-gray-600">Saved from income {signed(m.saved, money)}</p>}
      {m.payroll !== null && <p className="text-gray-600">Payroll saving {signed(m.payroll, money)}</p>}
      {m.growth !== null && <p className="text-gray-600">Everything else {signed(m.growth, money)}</p>}
      {m.saved === null && <p className="text-gray-500">No transactions this month</p>}
    </div>
  );
}

/**
 * Splits each month's change in net worth into what you saved from income (from your
 * transactions) and everything else, and sums it all by year.
 */
export default function SavingsGrowthSection({ history }: { history: NetWorthWithOutside[] }) {
  const today = todayIso();
  const [span, setSpan] = useState<number>(12);
  const first = history[0]?.date;
  const load = useCallback(async (db: DbApi): Promise<{ savings: MonthlySavings[]; payroll: Record<string, number> }> => {
    if (!first) return { savings: [], payroll: {} };
    const [savings, payslips, rules, employerHsa] = await Promise.all([
      getMonthlySavingsRate(db, { months: Math.min(monthsBetween(first.slice(0, 7), today.slice(0, 7)), 240), today }),
      getPayslips(db),
      getMatchRules(db),
      getEmployerHsa(db),
    ]);
    return { savings, payroll: payrollByMonth(payslips, rules, employerHsa) };
  }, [first, today]);
  const { data: { savings, payroll: payrollMonths }, error } = useDbData(load, { savings: [] as MonthlySavings[], payroll: {} as Record<string, number> });

  // Months with no transactions at all aren't "saved nothing"; leave them out of the split.
  const savedByMonth = useMemo(
    () => Object.fromEntries(savings.filter((m) => m.income > 0 || m.spent > 0).map((m) => [m.month, m.saved])),
    [savings],
  );
  const months = useMemo(() => monthlyChanges(history, savedByMonth, payrollMonths), [history, savedByMonth, payrollMonths]);
  const years = useMemo(() => yearSummaries(history, savedByMonth, payrollMonths), [history, savedByMonth, payrollMonths]);
  const hasPayroll = Object.keys(payrollMonths).length > 0;
  if (months.length < 2) return null;

  const shown = months.slice(-span);
  const withSplit = shown.filter((m) => m.saved !== null);
  const total = shown.reduce((s, m) => s + m.change, 0);
  const saved = withSplit.reduce((s, m) => s + (m.saved ?? 0), 0);
  const payroll = withSplit.reduce((s, m) => s + (m.payroll ?? 0), 0);
  const growth = withSplit.reduce((s, m) => s + (m.growth ?? 0), 0);

  return (
    <Section
      title="Savings vs. everything else"
      description={`Each month's change in net worth, split into what you saved from income (income less spending in your transactions)${hasPayroll ? ', what payroll saved (from your payslips)' : ''} and everything else.`}
    >
      <ErrorNote message={error} />
      <div className={`grid grid-cols-1 ${hasPayroll ? 'sm:grid-cols-4' : 'sm:grid-cols-3'} gap-3 mb-3`}>
        <Kpi label={`Change, last ${shown.length} months`} value={signed(total)} tone={total >= 0 ? 'good' : 'bad'} />
        <Kpi
          label="Saved from income"
          value={withSplit.length ? signed(saved) : '—'}
          hint={withSplit.length ? `${withSplit.length} months with transactions` : 'No transactions in these months'}
        />
        {hasPayroll && <Kpi label="Payroll saving" value={withSplit.length ? signed(payroll) : '—'} hint="Retirement, HSA and match, from payslips" />}
        <Kpi label="Everything else" value={withSplit.length ? signed(growth) : '—'} hint={hasPayroll ? 'Markets, home value and loan principal' : 'Markets, home value, 401(k) payroll and loan principal'} />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
        <ul className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-gray-600" aria-label="Legend">
          <li className="flex items-center gap-1"><span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: SAVED_COLOR }} aria-hidden="true" />Saved from income</li>
          {hasPayroll && <li className="flex items-center gap-1"><span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: PAYROLL_COLOR }} aria-hidden="true" />Payroll saving</li>}
          <li className="flex items-center gap-1"><span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: GROWTH_COLOR }} aria-hidden="true" />Everything else</li>
          {withSplit.length < shown.length && (
            <li className="flex items-center gap-1"><span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: UNSPLIT_COLOR }} aria-hidden="true" />No transactions to split</li>
          )}
          <li className="flex items-center gap-1"><span className="inline-block h-2 w-2 rounded-full" style={{ background: CHANGE_COLOR }} aria-hidden="true" />Net change</li>
        </ul>
        <div className="flex gap-0.5" role="group" aria-label="Months shown">
          {SPANS.map((n) => (
            <button
              key={n}
              type="button"
              onClick={() => setSpan(n)}
              aria-pressed={span === n}
              className={`px-2 py-1 rounded-md text-xs font-medium ${span === n ? 'bg-primary-50 text-primary-600' : 'text-gray-500 hover:bg-gray-100'}`}
            >
              {n === 60 ? '5Y' : `${n}M`}
            </button>
          ))}
        </div>
      </div>
      <div className="h-56 sm:h-64 -ml-2">
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={shown.map((m) => ({ ...m, label: monthLabel(m.month), unsplit: m.saved === null ? m.change : null, payrollShown: m.saved === null ? null : m.payroll }))} stackOffset="sign" margin={{ top: 4, right: 12, bottom: 0, left: 0 }}>
            <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#E5E7EB" />
            <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#6B7280' }} tickLine={false} axisLine={false} minTickGap={8} />
            <YAxis tickFormatter={(v) => compact(Number(v))} tick={{ fontSize: 11, fill: '#6B7280' }} tickLine={false} axisLine={false} width={52} />
            <ReferenceLine y={0} stroke="#9CA3AF" />
            <Tooltip content={<MonthTooltip />} cursor={{ fill: '#F3F4F6' }} />
            <Bar dataKey="saved" stackId="split" fill={SAVED_COLOR} isAnimationActive={false} />
            <Bar dataKey="payrollShown" stackId="split" fill={PAYROLL_COLOR} isAnimationActive={false} />
            <Bar dataKey="growth" stackId="split" fill={GROWTH_COLOR} radius={[3, 3, 0, 0]} isAnimationActive={false} />
            <Bar dataKey="unsplit" stackId="split" fill={UNSPLIT_COLOR} radius={[3, 3, 0, 0]} isAnimationActive={false} />
            <Line dataKey="change" stroke="none" dot={{ r: 3.5, fill: CHANGE_COLOR, stroke: '#fff', strokeWidth: 1.5 }} activeDot={false} isAnimationActive={false} />
          </ComposedChart>
        </ResponsiveContainer>
      </div>
      <p className="mt-1 text-xs text-gray-500">
        Net worth on each month's last day is read between your recorded figures. {hasPayroll
          ? 'Payroll saving is counted in the month of each pay date. Months before your first payslip count it in "Everything else", along with loan principal.'
          : '"Everything else" includes payroll 401(k) contributions and loan principal, since they don\'t show up as savings in your transactions. Add payslips under Payroll saving to split them out.'}
      </p>

      <h3 className="text-sm font-semibold text-gray-700 mt-5 mb-1">By year</h3>
      {years.length === 0 ? <Empty>Not enough history yet.</Empty> : (
        <div className="overflow-x-auto -mx-1">
          <table className="w-full text-sm tabular-nums">
            <thead>
              <tr className="text-xs text-gray-500 text-right">
                <th className="text-left font-medium px-1 py-1">Year</th>
                <th className="font-medium px-1 py-1">Year end</th>
                <th className="font-medium px-1 py-1">Change</th>
                <th className="font-medium px-1 py-1">Saved</th>
                {hasPayroll && <th className="font-medium px-1 py-1">Payroll</th>}
                <th className="font-medium px-1 py-1">Everything else</th>
                <th className="font-medium px-1 py-1 hidden sm:table-cell">Best month</th>
                <th className="font-medium px-1 py-1 hidden sm:table-cell">Worst month</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {years.map((y) => (
                <tr key={y.year} className="text-right">
                  <td className="text-left px-1 py-1.5 font-medium text-gray-900">
                    {y.year}
                    {y.monthsCovered < 12 && <span className="block text-xs font-normal text-gray-500">{y.monthsCovered} months</span>}
                  </td>
                  <td className="px-1 py-1.5 text-gray-900">{moneyWhole(y.end)}</td>
                  <td className={`px-1 py-1.5 ${y.change >= 0 ? 'text-emerald-700' : 'text-red-700'}`}>
                    {signed(y.change)}
                    <span className="block text-xs text-gray-500">{y.changePct === null ? '' : `${y.change >= 0 ? '+' : '−'}${percent(Math.abs(y.changePct), 1)}`}</span>
                  </td>
                  <td className="px-1 py-1.5 text-gray-700">{y.saved === null ? '—' : signed(y.saved)}</td>
                  {hasPayroll && <td className="px-1 py-1.5 text-gray-700">{y.payroll === null ? '—' : signed(y.payroll)}</td>}
                  <td className="px-1 py-1.5 text-gray-700">{y.growth === null ? '—' : signed(y.growth)}</td>
                  <td className="px-1 py-1.5 text-gray-700 hidden sm:table-cell">{monthLabel(y.best.month)} {signed(y.best.change)}</td>
                  <td className="px-1 py-1.5 text-gray-700 hidden sm:table-cell">{monthLabel(y.worst.month)} {signed(y.worst.change)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Section>
  );
}
