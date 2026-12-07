import { useMemo, useState } from 'react';
import { changeBetween } from '../../db/netWorthSeries.js';
import { pointBefore } from '../../db/netWorth.js';
import { inputClass, money } from '../planning/shared';
import type { NetWorthWithOutside } from '../../types';

const GAIN = '#257de0';
const LOSS = '#ec4647';

const dateLabel = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
};
const signed = (value: number) => `${value >= 0 ? '+' : '−'}${money(Math.abs(value))}`;

/** A row of a diverging bar list: gains grow right of the center line, losses left. */
function ChangeBar({ label, sub, change, scale, color }: { label: string; sub?: string; change: number; scale: number; color?: string }) {
  const width = scale > 0 ? Math.max(2, (Math.abs(change) / scale) * 50) : 0;
  return (
    <li className="grid grid-cols-[minmax(0,8rem)_1fr_auto] sm:grid-cols-[minmax(0,14rem)_1fr_7rem] items-center gap-3 py-1" title={`${label}: ${signed(change)}`}>
      <div className="min-w-0 flex items-center gap-1.5">
        {color && <span className="inline-block h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: color }} aria-hidden="true" />}
        <div className="min-w-0">
          <p className="text-sm text-gray-900 truncate">{label}</p>
          {sub && <p className="text-xs text-gray-500 truncate">{sub}</p>}
        </div>
      </div>
      <div className="relative h-3" aria-hidden="true">
        <div className="absolute inset-y-0 left-1/2 w-px bg-gray-300" />
        <div
          className="absolute inset-y-0 rounded-sm"
          style={{
            background: change >= 0 ? GAIN : LOSS,
            width: `${width}%`,
            left: change >= 0 ? '50%' : `${50 - width}%`,
          }}
        />
      </div>
      <p className="tabular-nums text-sm text-right text-gray-900">{signed(change)}</p>
    </li>
  );
}

/** What moved net worth between two recorded dates, by category and by account. */
export default function ChangeBreakdown({ history }: { history: NetWorthWithOutside[] }) {
  // Only snapshots have a breakdown to compare.
  const snapshots = useMemo(() => history.filter((p) => p.source === 'fidelity'), [history]);
  const latest = snapshots[snapshots.length - 1];
  const defaultFrom = pointBefore(snapshots, 90) ?? snapshots[0];
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [showAccounts, setShowAccounts] = useState(false);

  const to = snapshots.find((p) => p.date === toDate) ?? latest;
  const from = snapshots.find((p) => p.date === fromDate) ?? defaultFrom;
  const result = useMemo(() => (from && to && from !== to ? changeBetween(from, to) : null), [from, to]);
  if (snapshots.length < 2 || !from || !to) return null;

  const options = [...snapshots].reverse();
  const bandScale = Math.max(...(result?.bands ?? []).map((b) => Math.abs(b.change)), 0);
  const accounts = result?.accounts ?? [];
  const accountScale = Math.max(...accounts.map((a) => Math.abs(a.change)), 0);
  const visibleAccounts = showAccounts ? accounts : accounts.slice(0, 8);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-2 text-sm">
        <label className="space-y-1">
          <span className="block text-xs font-medium text-gray-600">From</span>
          <select className={inputClass} value={from.date} onChange={(e) => setFromDate(e.target.value)}>
            {options.map((p) => <option key={p.date} value={p.date}>{dateLabel(p.date)}</option>)}
          </select>
        </label>
        <label className="space-y-1">
          <span className="block text-xs font-medium text-gray-600">To</span>
          <select className={inputClass} value={to.date} onChange={(e) => setToDate(e.target.value)}>
            {options.map((p) => <option key={p.date} value={p.date}>{dateLabel(p.date)}</option>)}
          </select>
        </label>
        {result && (
          <p className={`tabular-nums font-semibold pb-2 ${result.total >= 0 ? 'text-emerald-700' : 'text-red-700'}`}>
            Net worth {signed(result.total)}
          </p>
        )}
      </div>

      {!result ? (
        <p className="text-sm text-gray-500">Pick two different dates.</p>
      ) : (
        <>
          {from.date > to.date && <p className="text-xs text-amber-800">"From" is after "To", so the changes run backwards.</p>}
          <div>
            <h4 className="text-xs font-medium uppercase tracking-wide text-gray-500 mb-1">By category</h4>
            {result.bands.length === 0
              ? <p className="text-sm text-gray-500">No category changed.</p>
              : (
                <ul>
                  {result.bands.map((b) => (
                    <ChangeBar key={b.key} label={b.key} change={b.change} scale={bandScale} color={b.color} />
                  ))}
                </ul>
              )}
          </div>
          {accounts.length > 0 && (
            <div>
              <h4 className="text-xs font-medium uppercase tracking-wide text-gray-500 mb-1">By account, biggest first</h4>
              <ul>
                {visibleAccounts.map((a) => (
                  <ChangeBar
                    key={a.key}
                    label={a.name}
                    sub={a.before === null ? `${a.category} · new` : a.after === null ? `${a.category} · gone` : a.category}
                    change={a.change}
                    scale={accountScale}
                  />
                ))}
              </ul>
              {accounts.length > 8 && (
                <button type="button" className="text-sm text-primary-600 hover:underline mt-1" onClick={() => setShowAccounts((v) => !v)}>
                  {showAccounts ? 'Show fewer' : `Show all ${accounts.length}`}
                </button>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}
