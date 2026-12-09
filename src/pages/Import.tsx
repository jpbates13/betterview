import { useCallback, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { CheckCircle, ClipboardPaste, FileText, UploadCloud, X } from 'lucide-react';
import CsvMappingModal from '../components/transactions/CsvMappingModal';
import ImportResultsPanel from '../components/transactions/ImportResultsPanel';
import ExportSection from '../components/data/ExportSection';
import { Empty, ErrorNote, PageHeader, Section } from '../components/planning/ui';
import {
  errorMessage, inputClass, money, moneyWhole, primaryButtonClass, secondaryButtonClass, todayIso, useDbData, useMutation,
} from '../components/planning/shared';
import { CsvMappingRequiredError, importCsvToDatabase, saveCsvProfile, undoImportBatch } from '../csvImporter.js';
import { detectImport } from '../db/importDetect.js';
import type { DetectedImport } from '../db/importDetect.js';
import { doubleCountedAccounts, getNetWorthHistory, getOutsideAccounts, importAccountBalances, importNetWorthPoints, saveNetWorthSnapshot } from '../db/netWorth.js';
import { checkPayslips, getPayslips, savePayslips } from '../db/payslips.js';
import type { CsvProfile, DbApi, ImportSummary } from '../types';

type Status = 'ready' | 'saving' | 'done' | 'error';
interface Item {
  id: number;
  name: string;
  text: string;
  file: File | null;
  detected: DetectedImport;
  status: Status;
  message: string;
  /** Dated totals: '' for net worth, an outside account's name, or NEW_ACCOUNT. */
  target: string;
  newAccount: string;
  /** A Fidelity snapshot's date, when changed from the page's. */
  date: string;
  /** A finished CSV import, for its results panel (review, undo). */
  summary?: ImportSummary;
}
const NEW_ACCOUNT = '\u0000new';
type Mapping = { item: Item; headers: string[]; sampleRows: Array<Record<string, unknown>> };

const KIND_LABEL: Record<DetectedImport['kind'], string> = {
  transactions: 'Transactions (CSV)',
  payslips: 'Payslips',
  fidelity: 'Fidelity net worth page',
  history: 'Dated totals',
  unknown: 'Not recognized',
};

const dateLabel = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
};

let nextId = 1;

/** One place to bring in everything: drop files or paste text, and each is recognized. */
export default function Import() {
  const today = todayIso();
  const mutate = useMutation();
  const navigate = useNavigate();
  const [items, setItems] = useState<Item[]>([]);
  const [pasted, setPasted] = useState('');
  const [dragging, setDragging] = useState(false);
  const [mapping, setMapping] = useState<Mapping | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const load = useCallback(async (db: DbApi) => {
    const [outside, payslips, history] = await Promise.all([getOutsideAccounts(db), getPayslips(db), getNetWorthHistory(db)]);
    return { accounts: outside.map((a) => a.account), included: outside.filter((a) => a.include).map((a) => a.account), payslips, dates: new Set(history.map((p) => p.date)) };
  }, []);
  const { data: saved } = useDbData(load, { accounts: [] as string[], included: [] as string[], payslips: [] as Awaited<ReturnType<typeof getPayslips>>, dates: new Set<string>() });

  const add = useCallback((name: string, text: string, file: File | null) => {
    const detected = detectImport(text, { name, today });
    // Dated totals that name an outside account (a pension statement, say) go to it.
    const lower = text.toLowerCase();
    const target = detected.kind === 'history' ? saved.accounts.find((a) => lower.includes(a.toLowerCase())) ?? '' : '';
    setItems((list) => [...list, { id: nextId++, name, text, file, detected, status: 'ready', message: '', target, newAccount: '', date: '' }]);
  }, [today, saved.accounts]);

  const addFiles = async (files: FileList | null) => {
    for (const file of Array.from(files ?? [])) add(file.name, await file.text(), file);
  };
  const update = (id: number, change: Partial<Item>) => setItems((list) => list.map((i) => (i.id === id ? { ...i, ...change } : i)));

  const runCsv = async (item: Item, profile?: CsvProfile) => {
    const file = item.file ?? new File([item.text], item.name.endsWith('.csv') ? item.name : 'pasted.csv', { type: 'text/csv' });
    try {
      const summary = await mutate((db) => importCsvToDatabase(file, db, profile ? { profile } : undefined));
      const parts = [`Added ${summary.inserted} of ${summary.total}`];
      if (summary.duplicates) parts.push(`${summary.duplicates} already there`);
      if (summary.categorizedByRules) parts.push(`${summary.categorizedByRules} categorized by rules`);
      if (summary.skipped.length) parts.push(`${summary.skipped.length} rows skipped`);
      update(item.id, { status: 'done', message: `${parts.join(', ')}.`, summary });
    } catch (err) {
      if (err instanceof CsvMappingRequiredError) {
        update(item.id, { status: 'ready' });
        setMapping({ item, headers: err.headers, sampleRows: err.sampleRows });
      } else {
        update(item.id, { status: 'error', message: errorMessage(err, 'Import failed.') });
      }
    }
  };

  const run = async (item: Item, options: { totalOnly?: boolean } = {}) => {
    update(item.id, { status: 'saving', message: '' });
    const d = item.detected;
    try {
      if (d.kind === 'transactions') {
        await runCsv(item);
        return;
      }
      let message = '';
      if (d.kind === 'payslips') {
        await mutate((db) => savePayslips(db, d.payslips));
        message = `Saved ${d.payslips.length} payslip${d.payslips.length === 1 ? '' : 's'}.`;
      } else if (d.kind === 'fidelity') {
        const date = item.date || d.parsed.date || today;
        const snapshot = options.totalOnly ? { ...d.parsed, categories: [], accounts: [] } : d.parsed;
        await mutate((db) => saveNetWorthSnapshot(db, { ...snapshot, date }));
        message = `Saved net worth of ${money(d.parsed.netWorth)} for ${dateLabel(date)}${options.totalOnly ? ' (total only)' : ''}.`;
      } else if (d.kind === 'history') {
        const account = item.target === NEW_ACCOUNT ? item.newAccount.trim() : item.target;
        if (item.target) {
          const count = await mutate((db) => importAccountBalances(db, account, d.points));
          message = `Saved ${count} balance${count === 1 ? '' : 's'} for ${account}. It's added to net worth; change that under Net worth → Accounts.`;
        } else {
          const result = await mutate((db) => importNetWorthPoints(db, d.points));
          message = `Added ${result.added}${result.updated ? `, updated ${result.updated}` : ''}${result.keptSnapshots ? `, kept ${result.keptSnapshots} Fidelity snapshot${result.keptSnapshots === 1 ? '' : 's'}` : ''}.`;
        }
      }
      update(item.id, { status: 'done', message });
    } catch (err) {
      update(item.id, { status: 'error', message: errorMessage(err, 'Import failed.') });
    }
  };

  const undoCsv = async (item: Item, summary: ImportSummary) => {
    const confirmed = window.confirm(
      `Undo the import of ${summary.fileName}?\n\nThis removes the ${summary.inserted} transaction(s) it added, including any edits, tags and splits made to them since.`,
    );
    if (!confirmed) return;
    try {
      const removed = await mutate((db) => undoImportBatch(db, summary.batchId));
      update(item.id, { message: `Import undone. Removed ${removed} transaction${removed === 1 ? '' : 's'}.`, summary: undefined });
    } catch (err) {
      update(item.id, { status: 'error', message: errorMessage(err, 'Could not undo the import.') });
    }
  };

  const ready = items.filter((i) => i.status === 'ready' && i.detected.kind !== 'unknown'
    && !(i.detected.kind === 'fidelity' && i.detected.parsed.mismatched && i.detected.parsed.accounts.length > 0));
  const importAll = async () => {
    for (const item of ready) await run(item); // one at a time, in order
  };

  return (
    <div className="max-w-5xl mx-auto space-y-4 min-w-0">
      <PageHeader title="Import & export" description="Drop or paste anything you export: transaction CSVs, payslips, Fidelity's Net worth page, or dated balances. Or export a period as Excel or PDF below." />

      <Section title="Add" description="Each file or paste is recognized on its own; check it below, then import.">
        <label
          className={`flex flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed px-4 py-8 text-center cursor-pointer ${dragging ? 'border-primary-500 bg-primary-50' : 'border-gray-200 hover:border-gray-300'}`}
          onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
          onDragLeave={() => setDragging(false)}
          onDrop={async (e) => { e.preventDefault(); setDragging(false); await addFiles(e.dataTransfer.files); }}
        >
          <UploadCloud className="h-8 w-8 text-gray-400" aria-hidden="true" />
          <span className="text-sm font-medium text-gray-900">Drop files here, or click to choose</span>
          <span className="text-xs text-gray-500">CSV exports, payslips.txt, or text files with a copied page</span>
          <input ref={fileInput} type="file" multiple className="sr-only" accept=".csv,.txt,.json,text/*" onChange={async (e) => { await addFiles(e.target.files); e.target.value = ''; }} />
        </label>
        <div className="mt-4 space-y-2">
          <textarea
            className={`${inputClass} font-mono text-xs h-28 resize-y`}
            value={pasted}
            onChange={(e) => setPasted(e.target.value)}
            placeholder="Or paste a copied page here (Fidelity Net worth, a payslip, a table of dated balances)"
            aria-label="Pasted text"
          />
          <div className="flex justify-end">
            <button type="button" className={secondaryButtonClass} disabled={!pasted.trim()} onClick={() => { add('Pasted text', pasted, null); setPasted(''); }}>
              <ClipboardPaste className="h-4 w-4" aria-hidden="true" /> Add pasted text
            </button>
          </div>
        </div>
      </Section>

      <Section
        title="To import"
        action={items.length > 0 ? (
          <div className="flex gap-2">
            <button type="button" className={secondaryButtonClass} onClick={() => setItems((list) => list.filter((i) => i.status !== 'done'))}>Clear done</button>
            <button type="button" className={primaryButtonClass} disabled={ready.length === 0} onClick={importAll}>
              Import {ready.length > 1 ? `all ${ready.length}` : ready.length === 1 ? '1' : ''}
            </button>
          </div>
        ) : undefined}
      >
        {items.length === 0 ? <Empty>Nothing added yet.</Empty> : (
          <ul className="divide-y divide-gray-100">
            {items.map((item) => (
              <li key={item.id} className="py-3 space-y-2">
                <div className="flex items-start gap-3">
                  {item.status === 'done'
                    ? <CheckCircle className="h-5 w-5 text-emerald-600 mt-0.5 flex-shrink-0" aria-hidden="true" />
                    : <FileText className="h-5 w-5 text-gray-400 mt-0.5 flex-shrink-0" aria-hidden="true" />}
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium text-gray-900 truncate">{item.name}</p>
                    <p className={`text-xs ${item.detected.kind === 'unknown' ? 'text-amber-800' : 'text-gray-500'}`}>{KIND_LABEL[item.detected.kind]}</p>
                  </div>
                  {item.status !== 'done' && (
                    <button type="button" className="p-1 text-gray-400 hover:text-gray-700" aria-label={`Remove ${item.name}`} onClick={() => setItems((list) => list.filter((i) => i.id !== item.id))}>
                      <X className="h-4 w-4" />
                    </button>
                  )}
                </div>
                <div className="pl-8 space-y-2 text-sm text-gray-700">
                  <Preview item={item} saved={saved} onChange={(change) => update(item.id, change)} />
                  {item.status === 'error' && <ErrorNote message={item.message} />}
                  {item.status === 'done' && (item.summary ? (
                    <ImportResultsPanel
                      summary={item.summary}
                      onShowRows={() => navigate(`/?batch=${encodeURIComponent(item.summary!.batchId)}`)}
                      onUndo={() => undoCsv(item, item.summary!)}
                      onDismiss={() => update(item.id, { summary: undefined })}
                    />
                  ) : <p className="text-emerald-700">{item.message}</p>)}
                  {(item.status === 'ready' || item.status === 'error') && item.detected.kind !== 'unknown' && (
                    <div className="flex flex-wrap gap-2">
                      {item.detected.kind === 'fidelity' && item.detected.parsed.mismatched && item.detected.parsed.accounts.length > 0 ? (
                        <>
                          <button type="button" className={secondaryButtonClass} onClick={() => run(item)}>Save anyway</button>
                          <button type="button" className={primaryButtonClass} onClick={() => run(item, { totalOnly: true })}>Save the total only</button>
                        </>
                      ) : (
                        <button type="button" className={secondaryButtonClass} onClick={() => run(item)}>Import</button>
                      )}
                    </div>
                  )}
                  {item.status === 'saving' && <p className="text-gray-500">Importing…</p>}
                </div>
              </li>
            ))}
          </ul>
        )}
      </Section>

      {mapping && (
        <CsvMappingModal
          fileName={mapping.item.name}
          headers={mapping.headers}
          sampleRows={mapping.sampleRows}
          onCancel={() => setMapping(null)}
          onConfirm={async (profile: CsvProfile, saveProfile: boolean) => {
            const { item } = mapping;
            setMapping(null);
            if (saveProfile) await mutate((db) => saveCsvProfile(db, profile));
            update(item.id, { status: 'saving' });
            await runCsv(item, profile);
          }}
        />
      )}

      <ExportSection />
    </div>
  );
}

type Saved = { accounts: string[]; included: string[]; payslips: Awaited<ReturnType<typeof getPayslips>>; dates: Set<string> };

/** What an item holds and what importing it will do. */
function Preview({ item, saved, onChange }: { item: Item; saved: Saved; onChange: (change: Partial<Item>) => void }) {
  const d = item.detected;
  const issues = useMemo(() => {
    if (d.kind !== 'payslips') return [];
    const incoming = new Set(d.payslips.map((p) => p.payDate));
    const all = [...saved.payslips.filter((p) => !d.payslips.some((n) => n.id === p.id)), ...d.payslips];
    return checkPayslips(all).filter((issue) => incoming.has(issue.payDate));
  }, [d, saved.payslips]);
  if (item.status === 'done') return null;

  if (d.kind === 'unknown') {
    return (
      <p className="text-amber-800">
        This isn't a transactions CSV, payslips, Fidelity's Net worth page or a list of dated amounts. The
        {' '}<Link to="/net-worth" className="underline">Net worth</Link> page takes a few other formats.
      </p>
    );
  }
  if (d.kind === 'transactions') {
    const rows = item.text.split(/\r?\n/).filter((l) => l.trim()).length - 1;
    return <p>About {rows} rows. Saved formats are recognized; a new one asks which columns are which. Duplicates of what's already there are skipped.</p>;
  }
  if (d.kind === 'payslips') {
    const first = d.payslips[0];
    const last = d.payslips[d.payslips.length - 1];
    const replacing = d.payslips.filter((p) => saved.payslips.some((s) => s.id === p.id)).length;
    return (
      <>
        <p>
          {d.payslips.length} payslip{d.payslips.length === 1 ? '' : 's'}{d.payslips.length > 1 ? ` from ${dateLabel(first.payDate)} to ${dateLabel(last.payDate)}` : ` for ${dateLabel(first.payDate)}`}:
          {' '}{moneyWhole(d.payslips.reduce((s, p) => s + p.retirement.current, 0))} to retirement, {moneyWhole(d.payslips.reduce((s, p) => s + p.hsa.current, 0))} to the HSA.
          {replacing > 0 && ` Replaces ${replacing} already saved.`}
        </p>
        {d.unread > 0 && <p className="text-amber-800">{d.unread} piece{d.unread === 1 ? '' : 's'} of the text couldn't be read as a payslip.</p>}
        {issues.length > 0 && (
          <p className="text-amber-800">Worth a look: {issues.slice(0, 3).map((i) => `${dateLabel(i.payDate)}: ${i.problem}`).join(' ')}{issues.length > 3 ? ` And ${issues.length - 3} more.` : ''}</p>
        )}
      </>
    );
  }
  if (d.kind === 'fidelity') {
    const date = item.date || d.parsed.date;
    return (
      <>
        <div className="flex flex-wrap items-end gap-3">
          <label className="space-y-1"><span className="block text-xs text-gray-600">As of</span>
            <input type="date" className={inputClass} value={date} onChange={(e) => onChange({ date: e.target.value })} />
          </label>
          <p className="pb-2">Net worth <span className="font-semibold text-gray-900">{money(d.parsed.netWorth)}</span> across {d.parsed.accounts.length} accounts.</p>
        </div>
        {d.parsed.warnings.map((w) => <p key={w} className="text-amber-800">{w}</p>)}
        {doubleCountedAccounts(d.parsed.accounts, saved.included).map((name) => (
          <p key={name} className="text-amber-800">{name} is also under "Accounts outside Fidelity" and now has a balance here, so it would count twice. Turn off "Add to net worth" for it under Net worth → Accounts.</p>
        ))}
        {d.parsed.mismatched && d.parsed.accounts.length > 0 && <p>The accounts don't match the page's totals, so the paste may be cut off.</p>}
        {saved.dates.has(date) && <p className="text-gray-600">Replaces what's already saved for {dateLabel(date)}.</p>}
      </>
    );
  }
  // Dated totals
  const first = d.points[0];
  const last = d.points[d.points.length - 1];
  return (
    <>
      <p>
        {d.points.length} dated amount{d.points.length === 1 ? '' : 's'}
        {first && last ? `, ${dateLabel(first.date)} to ${dateLabel(last.date)} (latest ${money(last.netWorth)})` : ''}.
        {d.skipped.length > 0 && ` ${d.skipped.length} line${d.skipped.length === 1 ? '' : 's'} couldn't be read.`}
      </p>
      <label className="flex flex-wrap items-center gap-2">
        <span className="text-xs text-gray-600">These are</span>
        <select className={`${inputClass} w-auto`} value={item.target} onChange={(e) => onChange({ target: e.target.value })}>
          <option value="">Net worth totals</option>
          {saved.accounts.map((a) => <option key={a} value={a}>Balances of {a}</option>)}
          <option value={NEW_ACCOUNT}>Balances of another account…</option>
        </select>
        {item.target === NEW_ACCOUNT && (
          <input className={`${inputClass} w-56`} value={item.newAccount} placeholder="Account name" aria-label="Account name" onChange={(e) => onChange({ newAccount: e.target.value })} />
        )}
      </label>
    </>
  );
}
