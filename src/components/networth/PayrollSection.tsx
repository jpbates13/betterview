import { useCallback, useMemo, useState } from 'react';
import { Briefcase, ClipboardPaste, Plus, Trash2, X } from 'lucide-react';
import {
  deletePayslip, getMatchRules, getPayslips, parsePayslip, payrollByYear, payrollPerMonth, savePayslip, setMatchRules,
} from '../../db/payslips.js';
import type { MatchRule, Payslip } from '../../db/payslips.js';
import { Empty, ErrorNote, Kpi, Section } from '../planning/ui';
import {
  dangerIconButtonClass, errorMessage, iconButtonClass, inputClass, money, moneyWhole, primaryButtonClass, secondaryButtonClass,
  useDbData, useMutation,
} from '../planning/shared';
import type { DbApi } from '../../types';

const dateLabel = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
};
type RuleDraft = { from: string; rate: string; upTo: string; guaranteed: string };

/**
 * Saving that happens before pay reaches the bank: retirement and HSA deductions from
 * pasted payslips, and the employer's match worked out from its rules.
 */
export default function PayrollSection() {
  const load = useCallback(async (db: DbApi) => ({ payslips: await getPayslips(db), rules: await getMatchRules(db) }), []);
  const { data: { payslips, rules }, error: loadError } = useDbData(load, { payslips: [] as Payslip[], rules: [] as MatchRule[] });
  const mutate = useMutation();
  const [error, setError] = useState('');
  const [pasting, setPasting] = useState(false);
  const [text, setText] = useState('');
  const [ruleDraft, setRuleDraft] = useState<RuleDraft[] | null>(null);
  const parsed = useMemo(() => (text.trim() ? parsePayslip(text) : null), [text]);
  const perMonth = payrollPerMonth(payslips, rules);
  const years = payrollByYear(payslips, rules);

  const run = async (action: (db: DbApi) => Promise<void>, failure: string) => {
    try {
      await mutate(action);
      setError('');
      return true;
    } catch (err) {
      setError(errorMessage(err, failure));
      return false;
    }
  };
  const save = async () => {
    if (!parsed) return;
    if (await run((db) => savePayslip(db, parsed), 'Could not save the payslip.')) {
      setText('');
      setPasting(false);
    }
  };
  const saveRules = async () => {
    if (ruleDraft && await run((db) => setMatchRules(db, ruleDraft), 'Could not save the match.')) setRuleDraft(null);
  };
  const editRules = () => setRuleDraft(rules.length
    ? rules.map((r) => ({ from: r.from, rate: String(r.rate), upTo: String(r.upTo), guaranteed: String(r.guaranteed) }))
    : [{ from: '', rate: '', upTo: '', guaranteed: '' }]);
  const setRule = (i: number, change: Partial<RuleDraft>) => setRuleDraft((d) => d && d.map((r, j) => (j === i ? { ...r, ...change } : r)));

  return (
    <Section
      icon={Briefcase}
      title="Payroll saving"
      description="Retirement and HSA money taken out before your pay reaches the bank, plus your employer's match. Your transactions can't see it, so the goal outlooks add it from here."
      action={!pasting && (
        <button type="button" className={primaryButtonClass} onClick={() => setPasting(true)}>
          <ClipboardPaste className="h-4 w-4" aria-hidden="true" /> Paste a payslip
        </button>
      )}
    >
      <ErrorNote message={loadError || error} />
      {pasting && (
        <div className="mb-4 rounded-xl border border-gray-200 bg-gray-50 p-3 sm:p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-gray-900">Paste a payslip</h3>
            <button type="button" className={iconButtonClass} onClick={() => { setPasting(false); setText(''); }} aria-label="Close">
              <X className="h-4 w-4" />
            </button>
          </div>
          <p className="text-xs text-gray-500">
            Open a payslip on your payroll site, select it all, copy and paste it here. The last payslip of each year gives that whole year from its year-to-date column.
          </p>
          <textarea
            className={`${inputClass} font-mono text-xs h-40 resize-y`}
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Paste the payslip here"
            aria-label="Payslip"
            autoFocus
          />
          {text.trim() && !parsed && <p className="text-sm text-amber-800">No pay date and gross pay found. Copy the whole payslip.</p>}
          {parsed && (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <Kpi label="Paid" value={dateLabel(parsed.payDate)} hint={`${parsed.periods} paychecks a year`} />
                <Kpi label="Gross" value={money(parsed.gross.current)} hint={`${moneyWhole(parsed.gross.ytd)} this year`} />
                <Kpi label="Retirement" value={money(parsed.retirement.current)} hint={`${moneyWhole(parsed.retirement.ytd)} this year`} />
                <Kpi label="HSA" value={money(parsed.hsa.current)} hint={`${moneyWhole(parsed.hsa.ytd)} this year`} />
              </div>
              <p className="text-xs text-gray-600">
                Counted: {parsed.items.length ? parsed.items.map((i) => i.label).join(', ') : 'no retirement or HSA lines found'}.
                {payslips.some((p) => p.payDate === parsed.payDate) && ' This replaces the payslip already saved for that date.'}
              </p>
              <div className="flex justify-end gap-2">
                <button type="button" className={secondaryButtonClass} onClick={() => { setPasting(false); setText(''); }}>Cancel</button>
                <button type="button" className={primaryButtonClass} onClick={save}>Save payslip</button>
              </div>
            </>
          )}
        </div>
      )}

      {payslips.length === 0 && !pasting ? (
        <Empty>No payslips yet. Paste your latest one, and the last one of each earlier year for history.</Empty>
      ) : perMonth && (
        <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 mb-4">
          <Kpi label="Payroll saving" value={`${moneyWhole(perMonth.total)}/mo`} hint={`From the payslip of ${dateLabel(perMonth.asOf)}`} tone="good" />
          <Kpi label="Retirement" value={`${moneyWhole(perMonth.retirement)}/mo`} />
          <Kpi label="HSA" value={`${moneyWhole(perMonth.hsa)}/mo`} />
          <Kpi label="Employer match" value={rules.length ? `${moneyWhole(perMonth.match)}/mo` : '—'} hint={rules.length ? 'Worked out from the match below' : 'Add the match below'} />
        </div>
      )}

      {years.length > 0 && (
        <>
          <h3 className="text-sm font-semibold text-gray-700 mb-1">By year</h3>
          <div className="overflow-x-auto -mx-1 mb-4">
            <table className="w-full text-sm tabular-nums">
              <thead>
                <tr className="text-xs text-gray-500 text-right">
                  <th className="text-left font-medium px-1 py-1">Year</th>
                  <th className="font-medium px-1 py-1">Gross</th>
                  <th className="font-medium px-1 py-1">Retirement</th>
                  <th className="font-medium px-1 py-1">HSA</th>
                  <th className="font-medium px-1 py-1">Match</th>
                  <th className="font-medium px-1 py-1">Total saved</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {years.map((y) => (
                  <tr key={y.year} className="text-right">
                    <td className="text-left px-1 py-1.5 font-medium text-gray-900">
                      {y.year}
                      {!y.complete && <span className="block text-xs font-normal text-gray-500">to {dateLabel(y.asOf)}</span>}
                    </td>
                    <td className="px-1 py-1.5 text-gray-700">{moneyWhole(y.gross)}</td>
                    <td className="px-1 py-1.5 text-gray-700">{moneyWhole(y.retirement)}</td>
                    <td className="px-1 py-1.5 text-gray-700">{moneyWhole(y.hsa)}</td>
                    <td className="px-1 py-1.5 text-gray-700">{rules.length ? moneyWhole(y.match) : '—'}</td>
                    <td className="px-1 py-1.5 font-medium text-gray-900">{moneyWhole(y.total)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      <div className="flex items-baseline justify-between mb-1">
        <h3 className="text-sm font-semibold text-gray-700">Employer match</h3>
        {!ruleDraft && <button type="button" className={secondaryButtonClass} onClick={editRules}>{rules.length ? 'Edit' : 'Add the match'}</button>}
      </div>
      {!ruleDraft && (rules.length === 0
        ? <p className="text-sm text-gray-500 mb-3">Not set. For example, 50% of what you put in on up to 8% of pay.</p>
        : (
          <ul className="text-sm text-gray-700 mb-3 space-y-0.5">
            {rules.map((r) => (
              <li key={r.from}>
                From {dateLabel(r.from)}: {r.rate}% of what you put in, on up to {r.upTo}% of pay
                {r.guaranteed ? `, plus ${r.guaranteed}% of pay regardless` : ''}.
              </li>
            ))}
          </ul>
        ))}
      {ruleDraft && (
        <div className="mb-4 rounded-xl border border-gray-200 bg-gray-50 p-3 space-y-2 text-sm">
          {ruleDraft.map((r, i) => (
            <div key={i} className="flex flex-wrap items-end gap-2">
              <label className="space-y-1 w-40"><span className="block text-xs text-gray-600">Starting</span>
                <input type="date" className={inputClass} value={r.from} onChange={(e) => setRule(i, { from: e.target.value })} />
              </label>
              <label className="space-y-1 w-24"><span className="block text-xs text-gray-600">Match (%)</span>
                <input className={inputClass} inputMode="decimal" value={r.rate} placeholder="50" onChange={(e) => setRule(i, { rate: e.target.value })} />
              </label>
              <label className="space-y-1 w-28"><span className="block text-xs text-gray-600">On up to (% of pay)</span>
                <input className={inputClass} inputMode="decimal" value={r.upTo} placeholder="8" onChange={(e) => setRule(i, { upTo: e.target.value })} />
              </label>
              <label className="space-y-1 w-28"><span className="block text-xs text-gray-600">Plus (% of pay)</span>
                <input className={inputClass} inputMode="decimal" value={r.guaranteed} placeholder="0" onChange={(e) => setRule(i, { guaranteed: e.target.value })} />
              </label>
              <button type="button" className={dangerIconButtonClass} aria-label="Remove this match" onClick={() => setRuleDraft((d) => d && d.filter((_, j) => j !== i))}>
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
          ))}
          <div className="flex flex-wrap gap-2 pt-1">
            <button type="button" className={secondaryButtonClass} onClick={() => setRuleDraft((d) => [...(d ?? []), { from: '', rate: '', upTo: '', guaranteed: '' }])}>
              <Plus className="h-4 w-4" aria-hidden="true" /> A change in the match
            </button>
            <button type="button" className={primaryButtonClass} onClick={saveRules}>Save</button>
            <button type="button" className={secondaryButtonClass} onClick={() => setRuleDraft(null)}>Cancel</button>
          </div>
          <p className="text-xs text-gray-500">The match is worked out on gross pay, so bonuses and reimbursements count toward it. A guaranteed share paid once a year is spread over the year.</p>
        </div>
      )}

      {payslips.length > 0 && (
        <>
          <h3 className="text-sm font-semibold text-gray-700 mb-1">Saved payslips</h3>
          <ul className="divide-y divide-gray-100">
            {[...payslips].reverse().map((p) => (
              <li key={p.payDate} className="py-1.5 flex items-center justify-between gap-2 text-sm">
                <span className="text-gray-900">{dateLabel(p.payDate)}</span>
                <span className="flex items-center gap-2">
                  <span className="tabular-nums text-gray-600">{money(p.retirement.current + p.hsa.current)} saved of {money(p.gross.current)}</span>
                  <button type="button" className={dangerIconButtonClass} aria-label={`Delete the payslip from ${p.payDate}`} onClick={() => run((db) => deletePayslip(db, p.payDate), 'Could not delete it.')}>
                    <Trash2 className="h-4 w-4" />
                  </button>
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
    </Section>
  );
}
