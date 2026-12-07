// Works out what a dropped file or pasted text is, so one Import page can take all of it:
// a transactions CSV, payslips, Fidelity's Net worth page, or dated totals (net worth
// history or an account's balances). Pure; the page does the importing.
import { parseFidelityNetWorth, parseNetWorthHistory } from './netWorthParser.js';
import { parsePayslips } from './payslips.js';

const HEADER_WORDS = /\b(date|amount|description|debit|credit|payee|memo|category|transaction)\b/i;

/** A CSV with a header row that names transaction columns. */
const looksLikeTransactionsCsv = (text) => {
  const lines = String(text).replace(/\r\n?/g, '\n').split('\n').map((l) => l.trim()).filter(Boolean);
  // Some exports put a title line or two above the header.
  const header = lines.slice(0, 5).find((l) => (l.match(/,/g)?.length ?? 0) >= 2 && HEADER_WORDS.test(l));
  return Boolean(header) && lines.filter((l) => l.includes(',')).length >= 2;
};

/**
 * What `text` is. Returns { kind, ...what was read }:
 * - 'payslips': { payslips, unread }
 * - 'transactions': a CSV for the transactions importer (read there)
 * - 'fidelity': { parsed } from Fidelity Full View's Net worth page
 * - 'history': { points, skipped } dated totals
 * - 'unknown'
 */
export function detectImport(text, { name = '', today } = {}) {
  const body = String(text ?? '');
  if (!body.trim()) return { kind: 'unknown' };

  const slips = parsePayslips(body);
  if (slips.payslips.length > 0) return { kind: 'payslips', ...slips };

  const isCsv = /\.csv$/i.test(name);
  if (looksLikeTransactionsCsv(body)) {
    // A two-column date,value CSV is dated totals, not transactions.
    const history = parseNetWorthHistory(body);
    const columns = Math.max(...body.split(/\r?\n/).slice(0, 5).map((l) => l.split(',').length));
    if (columns <= 2 && history.points.length >= 2) return { kind: 'history', ...history };
    return { kind: 'transactions' };
  }

  // Credit Karma's home page mentions net worth too, but only its chart point is read.
  if (/Credit Karma/i.test(body)) {
    const history = parseNetWorthHistory(body);
    if (history.points.length > 0) return { kind: 'history', ...history };
  }

  const parsed = parseFidelityNetWorth(body, { today });
  if (parsed && (parsed.accounts.length > 0 || /net worth/i.test(body))) return { kind: 'fidelity', parsed };

  const history = parseNetWorthHistory(body);
  if (history.points.length > 0) return { kind: 'history', ...history };

  if (isCsv) return { kind: 'transactions' };
  return { kind: 'unknown' };
}
