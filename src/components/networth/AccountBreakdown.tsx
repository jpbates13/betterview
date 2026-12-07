import { useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { money } from '../planning/shared';
import { accountKey, CATEGORY_CHOICES } from '../../db/netWorthSeries.js';
import type { NetWorthAccount, NetWorthCategory, NetWorthWithOutside } from '../../types';
import AccountHistory from './AccountHistory';

const GROUPS = [
  { group: 'asset', label: 'Assets' },
  { group: 'liability', label: 'Liabilities' },
] as const;

/** Fidelity's accounts grouped the way the Net worth page groups them. */
export default function AccountBreakdown({
  categories,
  accounts,
  previous,
  assets,
  liabilities,
  history,
  onRecategorize,
}: {
  categories: NetWorthCategory[];
  accounts: NetWorthAccount[];
  previous?: NetWorthAccount[];
  assets?: number | null;
  liabilities?: number | null;
  /** When given, each account opens its balance history. */
  history?: NetWorthWithOutside[];
  /** When given, an open account can be moved to another category (null puts it back). */
  onRecategorize?: (key: string, category: string | null) => void;
}) {
  const [open, setOpen] = useState<string | null>(null);
  const previousByKey = new Map((previous ?? []).map((a) => [accountKey(a), a]));
  const groupTotals = { asset: assets, liability: liabilities };

  return (
    <div className="space-y-4">
      {GROUPS.map(({ group, label }) => {
        const inGroup = accounts.filter((a) => a.group === group);
        if (inGroup.length === 0) return null;
        // Categories in page order, plus any account category the totals didn't list.
        const names = [...new Set([
          ...categories.filter((c) => c.group === group).map((c) => c.name),
          ...inGroup.map((a) => a.category),
        ])];
        const groupTotal = groupTotals[group];
        return (
          <div key={group} className="min-w-0">
            <div className="flex items-baseline justify-between border-b border-gray-200 pb-1 mb-1">
              <h4 className="text-sm font-semibold text-gray-900">{label}</h4>
              {groupTotal !== undefined && groupTotal !== null && (
                <span className="tabular-nums text-sm font-semibold text-gray-900">{money(groupTotal)}</span>
              )}
            </div>
            {names.map((name) => {
              const rows = inGroup.filter((a) => a.category === name);
              if (rows.length === 0) return null;
              const total = categories.find((c) => c.group === group && c.name === name)?.total
                ?? rows.reduce((sum, a) => sum + (a.balance ?? 0), 0);
              return (
                <div key={name} className="mt-2">
                  <div className="flex items-baseline justify-between text-xs font-medium uppercase tracking-wide text-gray-500">
                    <span>{name}</span>
                    <span className="tabular-nums">{money(total)}</span>
                  </div>
                  <ul className="divide-y divide-gray-100">
                    {rows.map((a) => {
                      const before = previousByKey.get(accountKey(a));
                      const change = previous && a.balance !== null && before?.balance !== null && before?.balance !== undefined
                        ? a.balance - before.balance
                        : null;
                      const detail = [a.type, a.mask && `••${a.mask}`, a.institution].filter(Boolean).join(' · ');
                      return (
                        <li key={accountKey(a)}>
                          {(() => {
                            const body = (
                              <>
                                <div className="min-w-0 flex-1">
                                    <p className="text-sm text-gray-900 truncate">{a.name}</p>
                                    <p className="text-xs text-gray-500 truncate">{detail}{a.updated ? ` · ${a.updated}` : ''}</p>
                                    {a.fidelityCategory && <p className="text-xs text-gray-500 truncate">Moved from {a.fidelityCategory}</p>}
                                  </div>
                                  <div className="text-right shrink-0">
                                    <p className={`tabular-nums text-sm ${a.balance !== null && a.balance < 0 ? 'text-red-700' : 'text-gray-900'}`}>
                                      {a.balance === null ? 'Not available' : money(a.balance)}
                                    </p>
                                    {change !== null && Math.abs(change) >= 0.005 && (
                                      <p className={`tabular-nums text-xs ${change >= 0 ? 'text-emerald-700' : 'text-red-700'}`}>
                                        {change >= 0 ? '+' : '−'}{money(Math.abs(change))}
                                      </p>
                                    )}
                                    {previous && !before && <p className="text-xs text-gray-500">New</p>}
                                  </div>
                              </>
                            );
                            if (!history) return <div className="py-1.5 flex items-start justify-between gap-3">{body}</div>;
                            const isOpen = open === accountKey(a);
                            const Chevron = isOpen ? ChevronDown : ChevronRight;
                            return (
                              <>
                                <button
                                  type="button"
                                  className="w-full text-left py-1.5 flex items-start justify-between gap-3 hover:bg-gray-50 rounded"
                                  aria-expanded={isOpen}
                                  onClick={() => setOpen(isOpen ? null : accountKey(a))}
                                >
                                  <Chevron className="h-4 w-4 mt-0.5 shrink-0 text-gray-400" aria-hidden="true" />
                                  {body}
                                </button>
                                {isOpen && onRecategorize && (
                                  <div className="flex flex-wrap items-center gap-2 pl-6 pt-1 text-xs text-gray-600">
                                    <label className="flex items-center gap-2">
                                      Category
                                      <select
                                        className="rounded-md border border-gray-300 bg-white px-2 py-1 text-xs text-gray-900"
                                        value={a.category}
                                        onChange={(e) => onRecategorize(
                                          accountKey(a),
                                          e.target.value === (a.fidelityCategory ?? a.category) && a.fidelityCategory ? null : e.target.value,
                                        )}
                                      >
                                        {[...new Set([...CATEGORY_CHOICES[a.group], a.fidelityCategory ?? a.category])].map((c) => (
                                          <option key={c} value={c}>{c}{c === (a.fidelityCategory ?? a.category) ? ' (Fidelity)' : ''}</option>
                                        ))}
                                      </select>
                                    </label>
                                    {a.fidelityCategory && (
                                      <button type="button" className="text-primary-600 hover:underline" onClick={() => onRecategorize(accountKey(a), null)}>
                                        Use Fidelity's
                                      </button>
                                    )}
                                    <span className="text-gray-500">Applies to every snapshot, including future pastes.</span>
                                  </div>
                                )}
                                {isOpen && <AccountHistory history={history} accountKey={accountKey(a)} />}
                              </>
                            );
                          })()}
                        </li>
                      );
                    })}
                  </ul>
                </div>
              );
            })}
          </div>
        );
      })}
    </div>
  );
}
