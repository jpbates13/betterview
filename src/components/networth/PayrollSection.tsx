import { useCallback, useMemo, useState } from 'react';
import { Briefcase, ClipboardPaste, Plus, Trash2, X } from 'lucide-react';
import {
  checkPayslips, deletePayslip, getDeposits, getEmployerHsa, getFirstTransactionDate, getMatchRules, getPayslips, matchDeposits, parsePayslips,
  payrollByYear, payrollPerMonth, savePayslips, setEmployerHsa, setMatchRules,
} from '../../db/payslips.js';
import type { MatchRule, Payslip } from '../../db/payslips.js';
import { Empty, ErrorNote, Kpi, Section } from '../planning/ui';
import {
  dangerIconButtonClass, errorMessage, iconButtonClass, inputClass, money, moneyWhole, monthLabel, primaryButtonClass,
  secondaryButtonClass, useDbData, useMutation,
} from '../planning/shared';
import type { DbApi } from '../../types';

const dateLabel = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
};
type RuleDraft = { from: string; rate: string; upTo: string; guaranteed: string; paid: 'paycheck' | 'january' };

/**
 * Saving that happens before pay reaches the bank: retirement and HSA deductions from
 * pasted payslips, and the employer's match worked out from its rules.
 */
export default function PayrollSection() {
  const load = useCallback(async (db: DbApi) => {
    const payslips = await getPayslips(db);
    // Only paychecks from when your transactions start can have a deposit to match.
    const since = await getFirstTransactionDate(db);
    const checkable = since ? payslips.filter((p) => p.payDate >= since) : [];
    const deposits = checkable.length
      ? await getDeposits(db, { start: since ?? '', end: `${checkable[checkable.length - 1].payDate.slice(0, 10)}~` })
      : [];
    return {
      payslips, rules: await getMatchRules(db), employerHsa: await getEmployerHsa(db), deposits: { ...matchDeposits(checkable, deposits), since },
    };
  }, []);
  const { data: { payslips, rules, employerHsa, deposits }, error: loadError } = useDbData(load, {
    payslips: [] as Payslip[], rules: [] as MatchRule[], employerHsa: {} as Record<string, number>, deposits: { matched: [], unmatched: [], since: null } as ReturnType<typeof matchDeposits> & { since: string | null },
  });
  const mutate = useMutation();
  const [error, setError] = useState('');
  const [pasting, setPasting] = useState(false);
  const [text, setText] = useState('');
  const [ruleDraft, setRuleDraft] = useState<RuleDraft[] | null>(null);
  const [hsaDraft, setHsaDraft] = useState<{ year: string; amount: string }[] | null>(null);
  const parsed = useMemo(() => (text.trim() ? parsePayslips(text) : null), [text]);
  // Checked alongside what's saved (so a gap shows), but only the new payslips are reported.
  const issues = useMemo(() => {
    if (!parsed) return [];
    const incoming = new Set(parsed.payslips.map((p) => p.payDate));
    const all = [...payslips.filter((p) => !parsed.payslips.some((n) => n.id === p.id)), ...parsed.payslips];
    return checkPayslips(all).filter((issue) => incoming.has(issue.payDate));
  }, [parsed, payslips]);
  const [showAll, setShowAll] = useState(false);
  const perMonth = payrollPerMonth(payslips, rules, employerHsa);
  const years = payrollByYear(payslips, rules, undefined, employerHsa);
  const hsaYears = Object.entries(employerHsa).sort(([a], [b]) => a.localeCompare(b));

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
    if (!parsed?.payslips.length) return;
    if (await run((db) => savePayslips(db, parsed.payslips), 'Could not save the payslips.')) {
      setText('');
      setPasting(false);
    }
  };
  const saveRules = async () => {
    if (ruleDraft && await run((db) => setMatchRules(db, ruleDraft), 'Could not save the match.')) setRuleDraft(null);
  };
  const editRules = () => setRuleDraft(rules.length
    ? rules.map((r) => ({ from: r.from, rate: String(r.rate), upTo: String(r.upTo), guaranteed: String(r.guaranteed), paid: r.paid ?? 'paycheck' }))
    : [{ from: '', rate: '', upTo: '', guaranteed: '', paid: 'paycheck' }]);
  const saveHsa = async () => {
    if (!hsaDraft) return;
    const byYear = Object.fromEntries(hsaDraft.filter((r) => r.year.trim() || r.amount.trim()).map((r) => [r.year.trim(), r.amount]));
    if (hsaDraft.some((r) => r.amount.trim() && !r.year.trim())) {
      setError('Enter the year for each HSA amount.');
      return;
    }
    if (await run((db) => setEmployerHsa(db, byYear), 'Could not save the HSA contribution.')) setHsaDraft(null);
  };
  const editHsa = () => setHsaDraft(hsaYears.length
    ? hsaYears.map(([year, amount]) => ({ year, amount: String(amount) }))
    : [{ year: new Date().getFullYear().toString(), amount: '' }]);
  const setRule = (i: number, change: Partial<RuleDraft>) => setRuleDraft((d) => d && d.map((r, j) => (j === i ? { ...r, ...change } : r)));

  return (
    <Section
      icon={Briefcase}
      title="Payroll saving"
      description="Retirement and HSA money taken out before your pay reaches the bank, plus your employer's match. Your transactions can't see it, so the goal outlooks add it from here."
      action={!pasting && (
        <button type="button" className={primaryButtonClass} onClick={() => setPasting(true)}>
          <ClipboardPaste className="h-4 w-4" aria-hidden="true" /> Add payslips
        </button>
      )}
    >
      <ErrorNote message={loadError || error} />
      {pasting && (
        <div className="mb-4 rounded-xl border border-gray-200 bg-gray-50 p-3 sm:p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-gray-900">Add payslips</h3>
            <button type="button" className={iconButtonClass} onClick={() => { setPasting(false); setText(''); }} aria-label="Close">
              <X className="h-4 w-4" />
            </button>
          </div>
          <p className="text-xs text-gray-500">
            Paste one payslip copied from your payroll site, or load the payslips.txt that the export script (scripts/payslips-export.js in the repo) downloads from Oracle's Payslips page. With only some payslips, the last one of each year still gives that whole year.
          </p>
          <input
            type="file"
            accept=".txt,text/plain"
            className="block text-xs text-gray-600"
            aria-label="Load payslips.txt"
            onChange={async (e) => {
              const file = e.target.files?.[0];
              if (file) setText(await file.text());
            }}
          />
          <textarea
            className={`${inputClass} font-mono text-xs h-40 resize-y`}
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Paste the payslip here"
            aria-label="Payslip"
            autoFocus
          />
          {text.trim() && parsed && parsed.payslips.length === 0 && <p className="text-sm text-amber-800">No payslips found: no pay date and gross pay. Copy the whole payslip.</p>}
          {parsed && parsed.payslips.length > 0 && (() => {
            const first = parsed.payslips[0];
            const last = parsed.payslips[parsed.payslips.length - 1];
            const one = parsed.payslips.length === 1;
            return (
              <>
                {one ? (
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    <Kpi label="Paid" value={dateLabel(first.payDate)} hint={`${first.periods} paychecks a year`} />
                    <Kpi label="Gross" value={money(first.gross.current)} hint={`${moneyWhole(first.gross.ytd)} this year`} />
                    <Kpi label="Retirement" value={money(first.retirement.current)} hint={`${moneyWhole(first.retirement.ytd)} this year`} />
                    <Kpi label="HSA" value={money(first.hsa.current)} hint={`${moneyWhole(first.hsa.ytd)} this year`} />
                  </div>
                ) : (
                  <p className="text-sm text-gray-700">
                    {parsed.payslips.length} payslips from {dateLabel(first.payDate)} to {dateLabel(last.payDate)}:{' '}
                    {moneyWhole(parsed.payslips.reduce((sum, p) => sum + p.retirement.current, 0))} to retirement and{' '}
                    {moneyWhole(parsed.payslips.reduce((sum, p) => sum + p.hsa.current, 0))} to the HSA.
                  </p>
                )}
                {one && (
                  <p className="text-xs text-gray-600">
                    Counted: {first.items.length ? first.items.map((i) => i.label).join(', ') : 'no retirement or HSA lines found'}.
                  </p>
                )}
                {parsed.unread > 0 && <p className="text-sm text-amber-800">{parsed.unread} piece{parsed.unread === 1 ? '' : 's'} of the text couldn't be read as a payslip and will be left out.</p>}
                {issues.length > 0 && (
                  <div className="text-sm text-amber-800 bg-amber-50 border border-amber-100 rounded-lg px-3 py-2">
                    <p className="font-medium">Worth a look:</p>
                    <ul className="list-disc pl-5">
                      {issues.slice(0, 8).map((issue) => <li key={`${issue.payDate}${issue.problem}`}>{dateLabel(issue.payDate)}: {issue.problem}</li>)}
                    </ul>
                    {issues.length > 8 && <p>And {issues.length - 8} more.</p>}
                  </div>
                )}
                <div className="flex justify-end gap-2">
                  <button type="button" className={secondaryButtonClass} onClick={() => { setPasting(false); setText(''); }}>Cancel</button>
                  <button type="button" className={primaryButtonClass} onClick={save}>{one ? 'Save payslip' : `Save ${parsed.payslips.length} payslips`}</button>
                </div>
              </>
            );
          })()}
        </div>
      )}

      {payslips.length === 0 && !pasting ? (
        <Empty>No payslips yet. Load payslips.txt from the export script, or paste one payslip.</Empty>
      ) : perMonth && (
        <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 mb-4">
          <Kpi label="Payroll saving" value={`${moneyWhole(perMonth.total)}/mo`} hint={`From the payslip of ${dateLabel(perMonth.asOf)}`} tone="good" />
          <Kpi label="Retirement" value={`${moneyWhole(perMonth.retirement)}/mo`} />
          <Kpi
            label="HSA"
            value={`${moneyWhole(perMonth.hsa + perMonth.employerHsa)}/mo`}
            hint={perMonth.employerHsa > 0 ? `${moneyWhole(perMonth.employerHsa)}/mo of it the employer's January deposit` : undefined}
          />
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
                    <td className="px-1 py-1.5 text-gray-700">
                      {moneyWhole(y.hsa + y.employerHsa)}
                      {y.employerHsa > 0 && <span className="block text-xs text-gray-500">{moneyWhole(y.employerHsa)} from employer</span>}
                    </td>
                    <td className="px-1 py-1.5 text-gray-700">
                      {rules.length ? moneyWhole(y.match) : '—'}
                      {y.pending > 0 && <span className="block text-xs text-gray-500">{moneyWhole(y.pending)} due {monthLabel(y.pendingMonth)}</span>}
                    </td>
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
      {rules.length > 0 && payslips.some((p) => !p.matchablePay) && (
        <p className="text-xs text-amber-700 mb-1">
          {payslips.filter((p) => !p.matchablePay).length} saved payslips don't have their earnings lines yet, so their match is figured on gross pay (reimbursements like tuition included). Load payslips.txt again to fix that.
        </p>
      )}
      {!ruleDraft && (rules.length === 0
        ? <p className="text-sm text-gray-500 mb-3">Not set. For example, 50% of what you put in on up to 8% of pay.</p>
        : (
          <ul className="text-sm text-gray-700 mb-3 space-y-0.5">
            {rules.map((r) => (
              <li key={r.from}>
                From {dateLabel(r.from)}: {r.rate}% of what you put in, on up to {r.upTo}% of pay
                {r.guaranteed ? `, plus ${r.guaranteed}% of pay regardless${r.paid === 'january' ? ', paid the next January' : ''}` : ''}.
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
              <label className="space-y-1 w-44"><span className="block text-xs text-gray-600">Paid</span>
                <select className={inputClass} value={r.paid} onChange={(e) => setRule(i, { paid: e.target.value === 'january' ? 'january' : 'paycheck' })}>
                  <option value="paycheck">With each paycheck</option>
                  <option value="january">The next January</option>
                </select>
              </label>
              <button type="button" className={dangerIconButtonClass} aria-label="Remove this match" onClick={() => setRuleDraft((d) => d && d.filter((_, j) => j !== i))}>
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
          ))}
          <div className="flex flex-wrap gap-2 pt-1">
            <button type="button" className={secondaryButtonClass} onClick={() => setRuleDraft((d) => [...(d ?? []), { from: '', rate: '', upTo: '', guaranteed: '', paid: 'paycheck' }])}>
              <Plus className="h-4 w-4" aria-hidden="true" /> A change in the match
            </button>
            <button type="button" className={primaryButtonClass} onClick={saveRules}>Save</button>
            <button type="button" className={secondaryButtonClass} onClick={() => setRuleDraft(null)}>Cancel</button>
          </div>
          <p className="text-xs text-gray-500">The match is worked out on salary, bonuses and awards from each payslip's earnings, not on reimbursements like tuition, recognition gifts or imputed income. A bonus is matched at what you defer from it (a bonus deferral line like STB or Bonus Def 401k), separately from your salary rate. A guaranteed share paid the next January counts toward the year it was earned here, and in that January in the monthly savings split.</p>
        </div>
      )}

      <div className="flex items-baseline justify-between mb-1">
        <h3 className="text-sm font-semibold text-gray-700">Employer HSA contribution</h3>
        {!hsaDraft && <button type="button" className={secondaryButtonClass} onClick={editHsa}>{hsaYears.length ? 'Edit' : 'Add'}</button>}
      </div>
      {!hsaDraft && (
        <p className="text-sm text-gray-700 mb-3">
          {hsaYears.length
            ? `${hsaYears.map(([year, amount]) => `${moneyWhole(amount)} in January ${year}`).join(', ')}.`
            : <span className="text-gray-500">Not set. A lump sum your employer puts in your HSA each January, which payslips don't show.</span>}
        </p>
      )}
      {hsaDraft && (
        <div className="mb-4 rounded-xl border border-gray-200 bg-gray-50 p-3 space-y-2 text-sm">
          {hsaDraft.map((r, i) => (
            <div key={i} className="flex flex-wrap items-end gap-2">
              <label className="space-y-1 w-24"><span className="block text-xs text-gray-600">Year</span>
                <input className={inputClass} inputMode="numeric" value={r.year} placeholder="2026" onChange={(e) => setHsaDraft((d) => d && d.map((x, j) => (j === i ? { ...x, year: e.target.value } : x)))} />
              </label>
              <label className="space-y-1 w-32"><span className="block text-xs text-gray-600">Amount ($)</span>
                <input className={inputClass} inputMode="decimal" value={r.amount} placeholder="500" onChange={(e) => setHsaDraft((d) => d && d.map((x, j) => (j === i ? { ...x, amount: e.target.value } : x)))} />
              </label>
              <button type="button" className={dangerIconButtonClass} aria-label="Remove this year" onClick={() => setHsaDraft((d) => d && d.filter((_, j) => j !== i))}>
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
          ))}
          <div className="flex flex-wrap gap-2 pt-1">
            <button
              type="button"
              className={secondaryButtonClass}
              onClick={() => setHsaDraft((d) => [...(d ?? []), { year: String(Math.max(new Date().getFullYear(), ...(d ?? []).map((x) => Number(x.year) || 0)) + ((d ?? []).length ? 1 : 0)), amount: '' }])}
            >
              <Plus className="h-4 w-4" aria-hidden="true" /> Another year
            </button>
            <button type="button" className={primaryButtonClass} onClick={saveHsa}>Save</button>
            <button type="button" className={secondaryButtonClass} onClick={() => setHsaDraft(null)}>Cancel</button>
          </div>
          <p className="text-xs text-gray-500">Counted as payroll saving in January of that year, with the employer match as money from your employer. Add next year's amount once you know it.</p>
        </div>
      )}

      {payslips.length > 0 && (
        <>
          <h3 className="text-sm font-semibold text-gray-700 mb-1">Saved payslips</h3>
          {deposits.matched.length + deposits.unmatched.length > 0 && (
            <p className="text-xs text-gray-500 mb-1">
              {deposits.matched.length} of {deposits.matched.length + deposits.unmatched.length} paychecks
              {deposits.since && deposits.since > payslips[0].payDate ? ` since your transactions start (${dateLabel(deposits.since)})` : ''}
              {' '}match a deposit of the same net pay in your transactions
              {deposits.unmatched.length > 0 && deposits.unmatched.length <= 5 ? `; no deposit found for ${deposits.unmatched.map((d) => dateLabel(d.split('#')[0])).join(', ')}` : ''}.
            </p>
          )}
          <ul className="divide-y divide-gray-100">
            {[...payslips].reverse().slice(0, showAll ? undefined : 10).map((p) => (
              <li key={p.id} className="py-1.5 flex items-center justify-between gap-2 text-sm">
                <span className="text-gray-900">{dateLabel(p.payDate)}</span>
                <span className="flex items-center gap-2">
                  <span className="tabular-nums text-gray-600">{money(p.retirement.current + p.hsa.current)} saved of {money(p.gross.current)}</span>
                  <button type="button" className={dangerIconButtonClass} aria-label={`Delete the payslip from ${p.payDate}`} onClick={() => run((db) => deletePayslip(db, p.id), 'Could not delete it.')}>
                    <Trash2 className="h-4 w-4" />
                  </button>
                </span>
              </li>
            ))}
          </ul>
          {payslips.length > 10 && (
            <button type="button" className="text-sm text-primary-600 hover:underline mt-2" onClick={() => setShowAll((v) => !v)}>
              {showAll ? 'Show fewer' : `Show all ${payslips.length}`}
            </button>
          )}
        </>
      )}
    </Section>
  );
}
