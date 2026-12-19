import { useCallback, useState } from 'react';
import { Link } from 'react-router-dom';
import { Wallet } from 'lucide-react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { getMatchRules, getPayslips, paycheckBreakdown } from '../../db/payslips.js';
import type { MatchRule, PaycheckRow, Payslip } from '../../db/payslips.js';
import { Empty, ErrorNote, Kpi, Section } from './ui';
import { money, moneyWhole, monthLabel, percent, useDbData } from './shared';
import type { DbApi } from '../../types';

// Bottom to top: what you keep, what you save, then what goes elsewhere.
const PARTS = [
  { key: 'net', name: 'Take-home pay', color: '#10B981' },
  { key: 'retirement', name: 'Retirement', color: '#8b5cf6' },
  { key: 'hsa', name: 'HSA', color: '#0EA5E9' },
  { key: 'other', name: 'Benefits and other deductions', color: '#94A3B8' },
  { key: 'taxes', name: 'Taxes', color: '#F97316' },
] as const;
const SPANS = [12, 24] as const;

const compact = (value: number) => (Math.abs(value) >= 1e3 ? `$${Math.round(value / 1e3)}K` : `$${Math.round(value)}`);

function PayTooltip({ active, payload }: { active?: boolean; payload?: { payload: PaycheckRow & { label: string } }[] }) {
  const row = active ? payload?.[0]?.payload : undefined;
  if (!row) return null;
  return (
    <div className="rounded-lg border border-gray-200 bg-white px-3 py-2 text-xs shadow-md space-y-0.5 tabular-nums">
      <p className="font-medium text-gray-900">{monthLabel(row.key, 'long')} · {row.paychecks} paycheck{row.paychecks === 1 ? '' : 's'}</p>
      <p className="font-semibold text-gray-900">Pay {money(row.pay)}</p>
      {[...PARTS].reverse().map((part) => (
        <p key={part.key} className="text-gray-600">{part.name} {money(row[part.key])}</p>
      ))}
      {row.nonpayroll > 0 && <p className="text-gray-600">Also paid with the check, not pay (like an expense reimbursement) {money(row.nonpayroll)}</p>}
      {row.match > 0 && <p className="text-gray-600">Employer match on top {money(row.match)}{row.matchLater > 0 ? `, ${money(row.matchLater)} of it paid next January` : ''}</p>}
    </div>
  );
}

/** Where each paycheck went, from saved payslips: taxes, saving, benefits and take-home pay. */
export default function PaycheckSection() {
  const [span, setSpan] = useState<number>(12);
  const load = useCallback(async (db: DbApi) => {
    const [payslips, rules] = await Promise.all([getPayslips(db), getMatchRules(db)]);
    return { payslips, rules };
  }, []);
  const { data: { payslips, rules }, error } = useDbData(load, { payslips: [] as Payslip[], rules: [] as MatchRule[] });

  const months = paycheckBreakdown(payslips, rules);
  const years = paycheckBreakdown(payslips, rules, { by: 'year' }).rows.reverse();
  const shown = months.rows.slice(-span).map((row) => ({ ...row, label: monthLabel(row.key) }));
  const latest = years[0];

  return (
    <Section
      id="pay"
      icon={Wallet}
      title="Where your pay goes"
      description="Each paycheck split into taxes, saving, benefits and what reaches your bank, from the payslips under Net worth → Savings."
      action={shown.length > 0 ? (
        <div className="inline-flex bg-gray-100 p-1 rounded-lg" role="group" aria-label="Months shown">
          {SPANS.map((n) => (
            <button
              key={n}
              type="button"
              onClick={() => setSpan(n)}
              aria-pressed={span === n}
              className={`px-3 py-1.5 text-sm font-medium rounded-md ${span === n ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-500 hover:text-gray-700'}`}
            >
              {n}m
            </button>
          ))}
        </div>
      ) : undefined}
    >
      <ErrorNote message={error} />
      {payslips.length === 0 ? (
        <Empty>
          No payslips yet. Add them under <Link to="/net-worth?view=savings" className="text-primary-600 hover:underline">Net worth → Savings</Link>.
        </Empty>
      ) : months.rows.length === 0 ? (
        <Empty>Your saved payslips don't include taxes yet. Import them again under Net worth → Savings to see this.</Empty>
      ) : (
        <>
          {latest && latest.pay > 0 && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-4">
              <Kpi label={`Pay in ${latest.key}`} value={moneyWhole(latest.pay)} hint={`${latest.paychecks} paychecks`} />
              <Kpi label="Taxes" value={percent(latest.taxes / latest.pay, 1)} hint={`${moneyWhole(latest.taxes)} of pay`} />
              <Kpi
                label="Saved through payroll"
                value={percent((latest.retirement + latest.hsa) / latest.pay, 1)}
                hint={`${moneyWhole(latest.retirement + latest.hsa)}, plus ${moneyWhole(latest.match)} match${latest.matchLater > 0 ? ` (${moneyWhole(latest.matchLater)} paid next January)` : ''}`}
                tone="good"
              />
              <Kpi label="Take-home" value={percent(latest.net / latest.pay, 1)} hint={`${moneyWhole(latest.net)} reached your bank`} />
            </div>
          )}

          <ul className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-gray-600 mb-2" aria-label="Legend">
            {[...PARTS].reverse().map((part) => (
              <li key={part.key} className="flex items-center gap-1">
                <span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: part.color }} aria-hidden="true" />
                {part.name}
              </li>
            ))}
          </ul>
          <div className="h-56 sm:h-64 -ml-2">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={shown} margin={{ top: 4, right: 8, bottom: 0, left: 0 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#E5E7EB" />
                <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#6B7280' }} tickLine={false} axisLine={false} minTickGap={8} />
                <YAxis tickFormatter={(v) => compact(Number(v))} tick={{ fontSize: 11, fill: '#6B7280' }} tickLine={false} axisLine={false} width={52} />
                <Tooltip content={<PayTooltip />} cursor={{ fill: '#F3F4F6' }} />
                {PARTS.map((part, i) => (
                  <Bar key={part.key} dataKey={part.key} stackId="pay" fill={part.color} maxBarSize={28} radius={i === PARTS.length - 1 ? [3, 3, 0, 0] : undefined} isAnimationActive={false} />
                ))}
              </BarChart>
            </ResponsiveContainer>
          </div>
          <p className="mt-1 text-xs text-gray-500">
            Pay is gross pay less imputed income (like group life insurance), which is taxed but never paid to you. Months with three paychecks show taller bars. Money paid with a check that isn't pay, like an expense reimbursement, is left out of take-home.
            {payslips.some((p) => p.nonpayroll === undefined) && ` ${payslips.filter((p) => p.nonpayroll === undefined).length} payslips were saved before those payments were kept, so any that came with them is counted as take-home and makes benefits look smaller; load payslips.txt again to fix that.`}
            {months.missing > 0 && ` ${months.missing} payslip${months.missing === 1 ? ' was' : 's were'} saved before taxes were kept and ${months.missing === 1 ? "isn't" : "aren't"} shown; import them again to include them.`}
          </p>

          <h3 className="text-sm font-semibold text-gray-700 mt-5 mb-1">By year</h3>
          <div className="overflow-x-auto -mx-1">
            <table className="w-full text-sm tabular-nums">
              <thead>
                <tr className="text-xs text-gray-500 text-right">
                  <th className="text-left font-medium px-1 py-1">Year</th>
                  <th className="font-medium px-1 py-1">Pay</th>
                  <th className="font-medium px-1 py-1">Taxes</th>
                  <th className="font-medium px-1 py-1">Retirement</th>
                  <th className="font-medium px-1 py-1">HSA</th>
                  <th className="font-medium px-1 py-1 hidden sm:table-cell">Benefits, other</th>
                  <th className="font-medium px-1 py-1">Take-home</th>
                  <th className="font-medium px-1 py-1 hidden sm:table-cell">Match</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {years.map((y) => (
                  <tr key={y.key} className="text-right">
                    <td className="text-left px-1 py-1.5 font-medium text-gray-900">
                      {y.key}
                      <span className="block text-xs font-normal text-gray-500">{y.paychecks} paychecks</span>
                    </td>
                    <td className="px-1 py-1.5 text-gray-900">{moneyWhole(y.pay)}</td>
                    <td className="px-1 py-1.5 text-gray-700">
                      {moneyWhole(y.taxes)}
                      <span className="block text-xs text-gray-500">{y.pay > 0 ? percent(y.taxes / y.pay, 1) : ''}</span>
                    </td>
                    <td className="px-1 py-1.5 text-gray-700">{moneyWhole(y.retirement)}</td>
                    <td className="px-1 py-1.5 text-gray-700">{moneyWhole(y.hsa)}</td>
                    <td className="px-1 py-1.5 text-gray-700 hidden sm:table-cell">{moneyWhole(y.other)}</td>
                    <td className="px-1 py-1.5 text-gray-700">
                      {moneyWhole(y.net)}
                      <span className="block text-xs text-gray-500">{y.pay > 0 ? percent(y.net / y.pay, 1) : ''}</span>
                    </td>
                    <td className="px-1 py-1.5 text-gray-700 hidden sm:table-cell">
                      {moneyWhole(y.match)}
                      {y.matchLater > 0 && <span className="block text-xs text-gray-500">{moneyWhole(y.matchLater)} paid next Jan</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </Section>
  );
}
