import { useState } from 'react';
import { FileSpreadsheet, FileText } from 'lucide-react';
import { ErrorNote, Section } from '../planning/ui';
import { errorMessage, inputClass, primaryButtonClass, secondaryButtonClass, todayIso } from '../planning/shared';
import { useDatabase } from '../../useDatabase';
import { downloadBytes } from '../../download.js';

type Preset = 'month' | 'ytd' | '12m' | 'lastYear' | 'all' | 'custom';
const PRESETS: { key: Preset; label: string }[] = [
  { key: 'month', label: 'This month' },
  { key: 'ytd', label: 'This year' },
  { key: '12m', label: 'Last 12 months' },
  { key: 'lastYear', label: 'Last year' },
  { key: 'all', label: 'Everything' },
  { key: 'custom', label: 'Custom' },
];

const iso = (d: Date) => d.toISOString().slice(0, 10);
const rangeFor = (preset: Preset, today: string): { start: string; end: string } | null => {
  const year = Number(today.slice(0, 4));
  const month = Number(today.slice(5, 7));
  switch (preset) {
    case 'month': return { start: `${today.slice(0, 7)}-01`, end: today };
    case 'ytd': return { start: `${year}-01-01`, end: today };
    case '12m': return { start: iso(new Date(Date.UTC(year - 1, month, 1))), end: iso(new Date(Date.UTC(year, month, 0))) };
    case 'lastYear': return { start: `${year - 1}-01-01`, end: `${year - 1}-12-31` };
    default: return null;
  }
};

/** Everything in a date range as an Excel workbook or a PDF summary, made in the browser. */
export default function ExportSection() {
  const { db } = useDatabase();
  const today = todayIso();
  const [preset, setPreset] = useState<Preset>('ytd');
  const [custom, setCustom] = useState({ start: `${today.slice(0, 4)}-01-01`, end: today });
  const [busy, setBusy] = useState<'xlsx' | 'pdf' | null>(null);
  const [error, setError] = useState('');
  const [done, setDone] = useState('');

  const pick = (next: Preset) => {
    setPreset(next);
    const range = rangeFor(next, today);
    if (range) setCustom(range);
  };

  const resolveRange = async () => {
    if (preset !== 'all') return preset === 'custom' ? custom : rangeFor(preset, today)!;
    const result = await db!.exec('SELECT MIN(date) AS first FROM transactions WHERE is_hidden = 0;');
    const first = String(result[0]?.values?.[0]?.[0] ?? today).slice(0, 10);
    const nw = await db!.exec('SELECT MIN(date) FROM net_worth_history;');
    const firstPoint = nw[0]?.values?.[0]?.[0];
    return { start: firstPoint && String(firstPoint) < first ? String(firstPoint) : first, end: today };
  };

  const download = async (kind: 'xlsx' | 'pdf') => {
    if (!db) return;
    setBusy(kind);
    setError('');
    setDone('');
    try {
      const range = await resolveRange();
      // Loaded on first use, so the export code doesn't slow down the app.
      const { buildReport } = await import('../../db/report.js');
      const report = await buildReport(db, { ...range, today });
      const name = `betterview-${range.start}-to-${range.end}`;
      if (kind === 'xlsx') {
        const { reportWorkbook } = await import('../../export/workbook.js');
        downloadBytes(reportWorkbook(report), `${name}.xlsx`, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      } else {
        const { reportPdf } = await import('../../export/pdf.js');
        downloadBytes(reportPdf(report), `${name}.pdf`, 'application/pdf');
      }
      setDone(`Downloaded ${name}.${kind}: ${report.transactions.length.toLocaleString()} transactions over ${report.months.length} month${report.months.length === 1 ? '' : 's'}.`);
    } catch (err) {
      setError(errorMessage(err, 'Could not make the export.'));
    } finally {
      setBusy(null);
    }
  };

  const shown = preset === 'custom' ? custom : rangeFor(preset, today);

  return (
    <Section
      icon={FileSpreadsheet}
      title="Export"
      description="Everything for a stretch of time: a full Excel workbook (every transaction, spending by category and month, savings rate, net worth and balances, payslips and match, loan and goal) or a few-page PDF summary."
    >
      <ErrorNote message={error} />
      <div className="flex flex-wrap gap-1.5 mb-3" role="group" aria-label="Period">
        {PRESETS.map((p) => (
          <button
            key={p.key}
            type="button"
            onClick={() => pick(p.key)}
            aria-pressed={preset === p.key}
            className={`px-3 py-1.5 text-sm font-medium rounded-md border ${preset === p.key ? 'bg-primary-50 border-primary-500 text-primary-900' : 'bg-white border-gray-200 text-gray-600 hover:bg-gray-50'}`}
          >
            {p.label}
          </button>
        ))}
      </div>
      <div className="flex flex-wrap items-end gap-3">
        {preset === 'custom' ? (
          <>
            <label className="space-y-1 text-sm"><span className="block text-xs text-gray-600">From</span>
              <input type="date" className={inputClass} value={custom.start} onChange={(e) => setCustom((c) => ({ ...c, start: e.target.value }))} />
            </label>
            <label className="space-y-1 text-sm"><span className="block text-xs text-gray-600">To</span>
              <input type="date" className={inputClass} value={custom.end} onChange={(e) => setCustom((c) => ({ ...c, end: e.target.value }))} />
            </label>
          </>
        ) : (
          <p className="pb-2 text-sm text-gray-600">{shown ? `${shown.start} to ${shown.end}` : 'From your first transaction or net worth figure to today'}</p>
        )}
        <div className="flex flex-wrap gap-2 sm:ml-auto">
          <button type="button" className={primaryButtonClass} onClick={() => download('xlsx')} disabled={!db || busy !== null}>
            <FileSpreadsheet className="h-4 w-4 inline -mt-0.5 mr-1.5" aria-hidden="true" />
            {busy === 'xlsx' ? 'Making…' : 'Excel workbook'}
          </button>
          <button type="button" className={secondaryButtonClass} onClick={() => download('pdf')} disabled={!db || busy !== null}>
            <FileText className="h-4 w-4 inline -mt-0.5 mr-1.5" aria-hidden="true" />
            {busy === 'pdf' ? 'Making…' : 'PDF summary'}
          </button>
        </div>
      </div>
      {done && <p className="mt-3 text-sm text-green-700">{done}</p>}
    </Section>
  );
}
