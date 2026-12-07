import { useCallback, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import type { FormEvent } from 'react';
import { ClipboardPaste, LineChart as LineChartIcon, ListPlus, Pencil, Plus, Trash2, X } from 'lucide-react';
import {
  addOutsideAccounts, deleteNetWorthPoint, getCategoryOverrides, getNetWorthHistory, getOutsideAccounts, importNetWorthPoints,
  pointBefore, saveNetWorthSnapshot, setCategoryOverride, setNetWorthPoint,
} from '../../db/netWorth.js';
import {
  applyCategoryOverrides, CATEGORY_CHOICES, outsideKey, unifyAccounts, withOutsideCategories,
} from '../../db/netWorthSeries.js';
import { parseFidelityNetWorth, parseNetWorthHistory } from '../../db/netWorthParser.js';
import { Empty, ErrorNote, Kpi, Loading, Section, SuccessNote } from '../planning/ui';
import {
  dangerIconButtonClass,
  errorMessage,
  iconButtonClass,
  inputClass,
  money,
  moneyWhole,
  primaryButtonClass,
  secondaryButtonClass,
  todayIso,
  useDbData,
  useMutation,
} from '../planning/shared';
import type { DbApi, NetWorthHistoryPoint, NetWorthWithOutside, ParsedNetWorth } from '../../types';
import AccountBreakdown from './AccountBreakdown';
import NetWorthExportMenu from './NetWorthExportMenu';
import NetWorthChart from './NetWorthChart';
import ChangeBreakdown from './ChangeBreakdown';
import SavingsGrowthSection from './SavingsGrowthSection';
import GoalSection from './GoalSection';
import LoanPayoffSection from './LoanPayoffSection';
import AccountBalancesSection from './AccountBalancesSection';
import PayrollSection from './PayrollSection';

type Panel = 'fidelity' | 'history' | 'figure' | null;

const TABS = [
  { key: 'overview', label: 'Overview' },
  { key: 'accounts', label: 'Accounts' },
  { key: 'savings', label: 'Savings' },
  { key: 'plan', label: 'Goal & loans' },
  { key: 'figures', label: 'Recorded figures' },
] as const;
type Tab = typeof TABS[number]['key'];

const textareaClass = `${inputClass} font-mono text-xs h-40 resize-y`;

const signedMoney = (value: number) => `${value >= 0 ? '+' : '−'}${moneyWhole(Math.abs(value))}`;
const dateLabel = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
};

function ChangeKpi({ history, days, label }: { history: NetWorthHistoryPoint[]; days: number; label: string }) {
  const latest = history[history.length - 1];
  const base = pointBefore(history, days);
  if (!latest || !base) return <Kpi label={label} value="—" hint="Not enough history yet" />;
  const change = latest.netWorth - base.netWorth;
  const pct = base.netWorth !== 0 ? ` (${change >= 0 ? '+' : '−'}${Math.abs((change / Math.abs(base.netWorth)) * 100).toFixed(1)}%)` : '';
  return (
    <Kpi
      label={label}
      value={signedMoney(change)}
      hint={`since ${dateLabel(base.date)}${pct}`}
      tone={change >= 0 ? 'good' : 'bad'}
    />
  );
}

export default function NetWorthHistorySection() {
  const today = todayIso();
  // Every total below includes the accounts outside Fidelity; `recorded` is the figure as saved.
  const load = useCallback(
    async (db: DbApi) => {
      // Snapshots keep Fidelity's categories; the ones you picked are laid over them here.
      const overrides = await getCategoryOverrides(db);
      const history = unifyAccounts(await getNetWorthHistory(db)).map((p) => applyCategoryOverrides(p, overrides));
      return { history: withOutsideCategories(addOutsideAccounts(history, await getOutsideAccounts(db)), overrides), overrides };
    },
    [],
  );
  const { data: loaded, isLoading, error: loadError } = useDbData(load, { history: [] as NetWorthWithOutside[], overrides: {} as Record<string, string> });
  const { history, overrides } = loaded;
  const mutate = useMutation();
  const recategorize = async (key: string, category: string | null) => {
    try {
      await mutate((db) => setCategoryOverride(db, key, category));
    } catch (err) {
      setError(errorMessage(err, 'Could not change the category.'));
    }
  };

  const [panel, setPanel] = useState<Panel>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [showAll, setShowAll] = useState(false);

  // Fidelity paste
  const [pageText, setPageText] = useState('');
  const [snapshotDate, setSnapshotDate] = useState('');
  const parsed: ParsedNetWorth | null = useMemo(
    () => (pageText.trim() ? parseFidelityNetWorth(pageText, { today }) : null),
    [pageText, today],
  );

  // History paste
  const [historyText, setHistoryText] = useState('');
  const parsedHistory = useMemo(() => parseNetWorthHistory(historyText), [historyText]);

  // Single figure
  const [editing, setEditing] = useState<NetWorthWithOutside | null>(null);
  const [figureDate, setFigureDate] = useState(today);
  const [figure, setFigure] = useState('');

  const openPanel = (next: Panel) => {
    setPanel(next);
    setError('');
    setNotice('');
    if (next === 'fidelity') {
      setPageText('');
      setSnapshotDate('');
    }
    if (next === 'history') setHistoryText('');
  };

  const openFigure = (point?: NetWorthWithOutside) => {
    openPanel('figure');
    setEditing(point ?? null);
    setFigureDate(point?.date ?? today);
    setFigure(point ? String(point.recorded) : '');
  };

  const run = async (change: (db: DbApi) => Promise<string>, failure: string) => {
    setIsSaving(true);
    setError('');
    try {
      const message = await mutate(change);
      setPanel(null);
      setEditing(null);
      setNotice(message);
    } catch (err) {
      setError(errorMessage(err, failure));
    } finally {
      setIsSaving(false);
    }
  };

  const effectiveSnapshotDate = snapshotDate || parsed?.date || today;
  const replacesDate = history.find((p) => p.date === effectiveSnapshotDate);

  // totalOnly drops the account detail, for a paste whose accounts don't add up.
  const saveSnapshot = (totalOnly = false) => {
    if (!parsed) return;
    const snapshot = totalOnly ? { ...parsed, categories: [], accounts: [] } : parsed;
    run(async (db) => {
      await saveNetWorthSnapshot(db, { ...snapshot, date: effectiveSnapshotDate });
      return `Saved net worth of ${money(parsed.netWorth)} for ${dateLabel(effectiveSnapshotDate)}${totalOnly ? ' (total only)' : ''}.`;
    }, 'Could not save the snapshot.');
  };

  // An account outside Fidelity that this paste now lists with a balance would count twice.
  const doubleCounted = useMemo(() => {
    if (!parsed) return [];
    const outside = new Set(history.flatMap((p) => Object.keys(p.outsideByAccount)).map((name) => name.trim().toLowerCase()));
    return parsed.accounts.filter((a) => a.balance !== null && outside.has(a.name.trim().toLowerCase())).map((a) => a.name);
  }, [parsed, history]);

  const importHistory = () => {
    run(async (db) => {
      const result = await importNetWorthPoints(db, parsedHistory.points);
      const parts = [`Added ${result.added}`];
      if (result.updated) parts.push(`updated ${result.updated}`);
      if (result.keptSnapshots) parts.push(`kept ${result.keptSnapshots} pasted Fidelity snapshot${result.keptSnapshots === 1 ? '' : 's'}`);
      return `${parts.join(', ')}.`;
    }, 'Could not import the history.');
  };

  const saveFigure = (event: FormEvent) => {
    event.preventDefault();
    run(async (db) => {
      await setNetWorthPoint(db, { id: editing?.id ?? null, date: figureDate, netWorth: figure });
      return `Saved ${dateLabel(figureDate)}.`;
    }, 'Could not save the figure.');
  };

  const handleDelete = async (point: NetWorthHistoryPoint) => {
    const what = point.source === 'fidelity' ? 'pasted Fidelity snapshot' : 'figure';
    if (!window.confirm(`Delete the ${what} from ${dateLabel(point.date)}?`)) return;
    try {
      await mutate((db) => deleteNetWorthPoint(db, point.id));
    } catch (err) {
      setError(errorMessage(err, 'Could not delete it.'));
    }
  };

  // The open tab lives in the address (?view=), so a reload or a link keeps it.
  const [params, setParams] = useSearchParams();
  const tab: Tab = TABS.some((t) => t.key === params.get('view')) ? params.get('view') as Tab : 'overview';
  const openTab = (key: Tab) => setParams((prev) => {
    const next = new URLSearchParams(prev);
    if (key === 'overview') next.delete('view');
    else next.set('view', key);
    return next;
  }, { replace: true });

  const latest = history[history.length - 1];
  const newestFirst = [...history].reverse();
  const visible = showAll ? newestFirst : newestFirst.slice(0, 10);
  const latestSnapshot = [...history].reverse().find((p) => p.source === 'fidelity');
  const previousSnapshot = latestSnapshot
    ? [...history].reverse().find((p) => p.source === 'fidelity' && p.date < latestSnapshot.date)
    : undefined;

  const closeButton = (
    <button type="button" className={iconButtonClass} onClick={() => setPanel(null)} aria-label="Close">
      <X className="h-4 w-4" />
    </button>
  );

  return (
    <>
      <Section
        icon={LineChartIcon}
        title="Summary"
        description="Paste Fidelity Full View's Net worth page to record a dated snapshot, or backfill older totals."
        action={(
          <>
            <button type="button" className={primaryButtonClass} onClick={() => openPanel('fidelity')}>
              <ClipboardPaste className="h-4 w-4" aria-hidden="true" /> Paste from Fidelity
            </button>
            <button type="button" className={secondaryButtonClass} onClick={() => openPanel('history')}>
              <ListPlus className="h-4 w-4" aria-hidden="true" /> Paste history
            </button>
            <button type="button" className={secondaryButtonClass} onClick={() => openFigure()}>
              <Plus className="h-4 w-4" aria-hidden="true" /> Add figure
            </button>
            {history.length > 0 && <NetWorthExportMenu history={history} />}
          </>
        )}
      >
        <ErrorNote message={loadError || (!panel ? error : '')} />
        {!panel && <SuccessNote message={notice} />}

        {panel === 'fidelity' && (
          <div className="mb-4 rounded-xl border border-gray-200 bg-gray-50 p-3 sm:p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-gray-900">Paste from Fidelity Full View</h3>
              {closeButton}
            </div>
            <p className="text-xs text-gray-500">
              On Fidelity, open Planning → Net worth, select the whole page (Ctrl+A), copy it and paste it here.
              Menus and disclaimers are ignored.
            </p>
            <ErrorNote message={error} />
            <textarea
              className={textareaClass}
              value={pageText}
              onChange={(e) => setPageText(e.target.value)}
              placeholder="Paste the Net worth page here"
              aria-label="Fidelity net worth page"
              autoFocus
            />
            {pageText.trim() && !parsed && (
              <p className="text-sm text-amber-800">This doesn't look like the Net worth page: no total or account lines were found.</p>
            )}
            {parsed && (
              <div className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                  <label className="text-sm text-gray-700 space-y-1 min-w-0">
                    <span className="block font-medium">As of</span>
                    <input
                      type="date"
                      value={effectiveSnapshotDate}
                      onChange={(e) => setSnapshotDate(e.target.value)}
                      className={inputClass}
                    />
                  </label>
                  <Kpi label="Net worth" value={money(parsed.netWorth)} />
                  <Kpi label="Assets" value={parsed.assets === null ? '—' : money(parsed.assets)} />
                  <Kpi label="Liabilities" value={parsed.liabilities === null ? '—' : money(parsed.liabilities)} />
                </div>
                {[
                  ...parsed.warnings,
                  ...doubleCounted.map((name) => `${name} is also under "Accounts outside Fidelity" and now has a balance here, so it would count twice. Turn off "Add to net worth" for it below.`),
                ].map((warning) => (
                  <p key={warning} className="text-sm text-amber-800 bg-amber-50 border border-amber-100 rounded-lg px-3 py-2">{warning}</p>
                ))}
                {(parsed.stale?.length ?? 0) > 0 && (
                  <p className="text-xs text-gray-600">
                    Not refreshed in over 30 days: {parsed.stale?.map((a) => `${a.name} (${a.updated})`).join(', ')}. Their old balances are counted as is.
                  </p>
                )}
                {(() => {
                  // Saved as Fidelity has it; shown with your categories.
                  const shown = applyCategoryOverrides(parsed, overrides);
                  return <AccountBreakdown categories={shown.categories} accounts={shown.accounts} />;
                })()}
                {parsed.mismatched && parsed.accounts.length > 0 && (
                  <p className="text-sm text-gray-700">
                    The accounts don't match the page's totals, so the paste may be cut off. Copy the whole page again, or save just the total.
                  </p>
                )}
                {replacesDate && (
                  <p className="text-sm text-gray-600">
                    This replaces the {replacesDate.source === 'fidelity' ? 'snapshot' : 'figure'} already saved for {dateLabel(effectiveSnapshotDate)} ({money(replacesDate.recorded)}).
                  </p>
                )}
                <div className="flex gap-2 justify-end">
                  <button type="button" className={secondaryButtonClass} onClick={() => setPanel(null)}>Cancel</button>
                  {parsed.mismatched && parsed.accounts.length > 0 ? (
                    <>
                      <button type="button" className={secondaryButtonClass} disabled={isSaving} onClick={() => saveSnapshot(false)}>
                        Save anyway
                      </button>
                      <button type="button" className={primaryButtonClass} disabled={isSaving} onClick={() => saveSnapshot(true)}>
                        {isSaving ? 'Saving…' : 'Save the total only'}
                      </button>
                    </>
                  ) : (
                    <button type="button" className={primaryButtonClass} disabled={isSaving} onClick={() => saveSnapshot(false)}>
                      {isSaving ? 'Saving…' : 'Save snapshot'}
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        )}

        {panel === 'history' && (
          <div className="mb-4 rounded-xl border border-gray-200 bg-gray-50 p-3 sm:p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-gray-900">Paste historical totals</h3>
              {closeButton}
            </div>
            <p className="text-xs text-gray-500">
              One date and total per line, such as <code>10/12/2026 $123,456.78</code>, <code>2026-10-12, 123456.78</code> or <code>Jan 2023 $250K</code> (a month alone counts as its last day). You can also paste a chart's data as JSON, copied from the response in your browser's Network tab.
              Fidelity's chart "View as a table" copies in this shape too. Dates that already have a pasted Fidelity snapshot keep it.
            </p>
            <ErrorNote message={error} />
            <textarea
              className={textareaClass}
              value={historyText}
              onChange={(e) => setHistoryText(e.target.value)}
              placeholder={'01/31/2025 $310,000\n02/28/2025 $315,250.10'}
              aria-label="Historical net worth figures"
              autoFocus
            />
            {historyText.trim() && (
              <div className="text-sm text-gray-700 space-y-1">
                {parsedHistory.points.length > 0 ? (
                  <p>
                    Found {parsedHistory.points.length} figure{parsedHistory.points.length === 1 ? '' : 's'} from{' '}
                    {dateLabel(parsedHistory.points[0].date)} ({money(parsedHistory.points[0].netWorth)}) to{' '}
                    {dateLabel(parsedHistory.points[parsedHistory.points.length - 1].date)} ({money(parsedHistory.points[parsedHistory.points.length - 1].netWorth)}).
                  </p>
                ) : (
                  <p className="text-amber-800">No date and amount pairs found yet.</p>
                )}
                {parsedHistory.skipped.length > 0 && (
                  <p className="text-amber-800">
                    Skipped {parsedHistory.skipped.length} line{parsedHistory.skipped.length === 1 ? '' : 's'} that couldn't be read
                    (first: “{parsedHistory.skipped[0]}”).
                  </p>
                )}
              </div>
            )}
            <div className="flex gap-2 justify-end">
              <button type="button" className={secondaryButtonClass} onClick={() => setPanel(null)}>Cancel</button>
              <button type="button" className={primaryButtonClass} disabled={isSaving || parsedHistory.points.length === 0} onClick={importHistory}>
                {isSaving ? 'Importing…' : `Import ${parsedHistory.points.length || ''} figure${parsedHistory.points.length === 1 ? '' : 's'}`}
              </button>
            </div>
          </div>
        )}

        {panel === 'figure' && (
          <form onSubmit={saveFigure} className="mb-4 rounded-xl border border-gray-200 bg-gray-50 p-3 sm:p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-gray-900">{editing ? 'Edit figure' : 'Add a net worth figure'}</h3>
              {closeButton}
            </div>
            <ErrorNote message={error} />
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="text-sm text-gray-700 space-y-1 min-w-0">
                <span className="block font-medium">Date</span>
                <input type="date" value={figureDate} max={today} onChange={(e) => setFigureDate(e.target.value)} className={inputClass} required />
              </label>
              <label className="text-sm text-gray-700 space-y-1 min-w-0">
                <span className="block font-medium">Total net worth</span>
                <input
                  inputMode="decimal"
                  value={figure}
                  onChange={(e) => setFigure(e.target.value)}
                  className={inputClass}
                  placeholder="$350,000"
                  required
                />
              </label>
            </div>
            <div className="flex gap-2 justify-end">
              <button type="button" className={secondaryButtonClass} onClick={() => setPanel(null)}>Cancel</button>
              <button type="submit" className={primaryButtonClass} disabled={isSaving}>{isSaving ? 'Saving…' : 'Save figure'}</button>
            </div>
          </form>
        )}

        {isLoading && history.length === 0 ? (
          <Loading />
        ) : history.length === 0 ? (
          <Empty>No net worth history yet. Paste your Fidelity Net worth page, or paste older totals to backfill.</Empty>
        ) : (
          <>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mb-4">
              <Kpi
                label="Net worth"
                value={moneyWhole(latest.netWorth)}
                hint={`as of ${dateLabel(latest.date)}${latest.outside ? `, incl. ${moneyWhole(latest.outside)} outside Fidelity` : ''}`}
              />
              <ChangeKpi history={history} days={90} label="Last 90 days" />
              <ChangeKpi history={history} days={365} label="Last 12 months" />
            </div>

          </>
        )}
      </Section>

      {history.length > 0 && (
        <div className="flex gap-1 overflow-x-auto border-b border-gray-200 -mb-2" role="tablist" aria-label="Net worth views">
          {TABS.map((t) => (
            <button
              key={t.key}
              type="button"
              role="tab"
              aria-selected={tab === t.key}
              onClick={() => openTab(t.key)}
              className={`shrink-0 px-3 py-2 text-sm font-medium border-b-2 -mb-px ${tab === t.key ? 'border-primary-600 text-primary-600' : 'border-transparent text-gray-500 hover:text-gray-800'}`}
            >
              {t.label}
            </button>
          ))}
        </div>
      )}

      {history.length > 0 && tab === 'overview' && (
        <>
          <Section title="Over time" description="Net worth by date. Pick a range, drag the bar under the chart to zoom, or switch to a breakdown.">
            <NetWorthChart history={history} />
          </Section>
          {history.filter((p) => p.source === 'fidelity').length > 1 && (
            <Section
              title="What changed"
              description="How each category and account moved between two Fidelity snapshots."
            >
              <ChangeBreakdown history={history} />
            </Section>
          )}
        </>
      )}

      {(history.length === 0 || tab === 'accounts') && (
        <>
          {latestSnapshot && (
            <Section
              title="Accounts"
              description={`From the Fidelity snapshot of ${dateLabel(latestSnapshot.date)}${previousSnapshot ? `, with changes since ${dateLabel(previousSnapshot.date)}` : ''}. Click an account to see its history.`}
            >
              <AccountBreakdown
                categories={latestSnapshot.categories}
                accounts={latestSnapshot.accounts}
                previous={previousSnapshot?.accounts}
                assets={latestSnapshot.assets}
                liabilities={latestSnapshot.liabilities}
                history={history}
                onRecategorize={recategorize}
              />
              {latestSnapshot.accounts
                .filter((a) => a.balance !== null && Object.keys(latestSnapshot.outsideByAccount).some((n) => n.trim().toLowerCase() === a.name.trim().toLowerCase()))
                .map((a) => (
                  <p key={a.name} className="mt-3 text-sm text-amber-800 bg-amber-50 border border-amber-100 rounded-lg px-3 py-2">
                    {a.name} has a balance in this snapshot and is also added from "Accounts outside Fidelity", so it counts twice. Turn off "Add to net worth" for it below.
                  </p>
                ))}
              {Object.keys(latestSnapshot.outsideByAccount).length > 0 && (
                <div className="mt-4 min-w-0">
                  <div className="flex items-baseline justify-between border-b border-gray-200 pb-1 mb-1">
                    <h4 className="text-sm font-semibold text-gray-900">Accounts outside Fidelity</h4>
                    <span className="tabular-nums text-sm font-semibold text-gray-900">{money(latestSnapshot.outside)}</span>
                  </div>
                  <ul className="divide-y divide-gray-100">
                    {Object.entries(latestSnapshot.outsideByAccount).map(([name, value]) => (
                      <li key={name} className="py-1.5 flex items-center justify-between gap-3">
                        <div className="min-w-0 flex-1">
                          <p className="text-sm text-gray-900 truncate">{name}</p>
                          <label className="flex items-center gap-2 text-xs text-gray-500">
                            <span className="sr-only">Category for {name}</span>
                            <select
                              className="rounded-md border border-gray-200 bg-white px-1.5 py-0.5 text-xs text-gray-700"
                              value={overrides[outsideKey(name)] ?? 'Outside Fidelity'}
                              onChange={(e) => recategorize(outsideKey(name), e.target.value === 'Outside Fidelity' ? null : e.target.value)}
                            >
                              <option value="Outside Fidelity">Outside Fidelity</option>
                              {CATEGORY_CHOICES[value < 0 ? 'liability' : 'asset'].map((c) => <option key={c} value={c}>{c}</option>)}
                            </select>
                          </label>
                        </div>
                        <p className={`tabular-nums text-sm ${value < 0 ? 'text-red-700' : 'text-gray-900'}`}>{money(value)}</p>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </Section>
          )}
          <AccountBalancesSection />
        </>
      )}

      {history.length > 0 && tab === 'savings' && (
        <>
          <SavingsGrowthSection history={history} />
          <PayrollSection />
        </>
      )}

      {history.length > 0 && tab === 'plan' && (
        <>
          <GoalSection history={history} />
          <LoanPayoffSection history={history} />
        </>
      )}

      {history.length > 0 && tab === 'figures' && (
        <Section title="Recorded figures" description="Every snapshot and figure, newest first.">
            <ul className="divide-y divide-gray-100">
              {visible.map((point) => (
                <li key={point.id} className="py-2 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-medium text-gray-900">{dateLabel(point.date)}</p>
                    <p className="text-xs text-gray-500">
                      {point.source === 'fidelity'
                        ? `Fidelity snapshot · ${point.accounts.length} accounts`
                        : 'Entered by hand'}
                    </p>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <div className="text-right mr-1">
                      <p className={`tabular-nums text-sm font-medium ${point.recorded < 0 ? 'text-red-700' : 'text-gray-900'}`}>{money(point.recorded)}</p>
                      {point.outside !== 0 && (
                        <p className="tabular-nums text-xs text-gray-500">{point.outside > 0 ? '+' : '−'}{money(Math.abs(point.outside))} outside Fidelity</p>
                      )}
                    </div>
                    {point.source === 'manual' && (
                      <button type="button" className={iconButtonClass} onClick={() => openFigure(point)} aria-label={`Edit the figure from ${point.date}`}>
                        <Pencil className="h-4 w-4" />
                      </button>
                    )}
                    <button type="button" className={dangerIconButtonClass} onClick={() => handleDelete(point)} aria-label={`Delete the figure from ${point.date}`}>
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </li>
              ))}
            </ul>
            {history.length > 10 && (
              <button type="button" className="text-sm text-primary-600 hover:underline mt-2" onClick={() => setShowAll((v) => !v)}>
                {showAll ? 'Show fewer' : `Show all ${history.length}`}
              </button>
            )}
        </Section>
      )}
    </>
  );
}
