// Payslips pasted from a payroll site, for the saving that never reaches your bank
// account: pre-tax retirement, HSA and the employer's match. Parsing is pure; storage
// lives in app_settings.
import { saveDbToBrowser } from '../dbStorage.js';
import { bootstrapSchema } from '../dbQueries.js';
import { binds, queryRows, round2 } from './sql.js';

const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
const DATE = String.raw`(\d{1,2})-([A-Za-z]{3})-(\d{4})`;
const NUMBER = String.raw`-?[\d,]+\.\d{2}`;
const toIso = (d, mon, y) => {
  const m = MONTHS[mon.toLowerCase()];
  return m ? `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}` : null;
};
const toNumber = (text) => Number(String(text).replace(/,/g, ''));
const PERIODS = { weekly: 52, biweekly: 26, 'bi-weekly': 26, semimonthly: 24, 'semi-monthly': 24, monthly: 12 };

const RETIREMENT = /\b(401\s?\(?k\)?|403\s?\(?b\)?|457|retire(?:ment)?|pension)\b/i;
const HSA = /\bHSA\b|health savings/i;
const SECTION = /^(Summary|Earnings|Pretax Deductions|Pre-tax Deductions|Employee Tax Deductions|Taxes|After Tax Deductions|Post-tax Deductions|Employer Contributions|Tax Withholding Information|Net Pay Distribution)\b/i;

/** "Label 1,234.56 7,890.12": the label and its amounts (current, then year to date). */
const amountsLine = (line) => {
  const numbers = [...line.matchAll(new RegExp(`(?:^|\\s)(${NUMBER})(?=\\s|$)`, 'g'))].map((m) => toNumber(m[1]));
  if (numbers.length === 0) return null;
  const label = line.replace(new RegExp(`(?:\\s+${NUMBER})+\\s*$`), '').trim();
  return { label, numbers };
};

/**
 * Reads one payslip's text. Returns null when it doesn't look like a payslip. Amounts
 * are { current, ytd }; a line with one figure is taken as year to date only.
 */
export function parsePayslip(text) {
  const lines = String(text || '')
    .replace(/\r\n?/g, '\n')
    .replace(/[\u00a0\u2000-\u200a\u202f]/g, ' ')
    .split('\n')
    .map((l) => l.replace(/\t+/g, ' ').replace(/\s{2,}/g, ' ').trim())
    .filter(Boolean);

  // "Biweekly 16-Nov-2026 29-Nov-2026 27-Nov-2026 150,500.00"
  let payDate = null;
  let periodStart = null;
  let periodEnd = null;
  let periods = null;
  let salary = null;
  for (const line of lines) {
    const dates = [...line.matchAll(new RegExp(DATE, 'g'))].map((m) => toIso(m[1], m[2], m[3]));
    if (dates.length >= 3 && dates.every(Boolean)) {
      [periodStart, periodEnd, payDate] = dates;
      const kind = line.match(/^([A-Za-z-]+)\s/);
      if (kind) periods = PERIODS[kind[1].toLowerCase()] ?? null;
      const tail = line.match(new RegExp(`(${NUMBER})\\s*$`));
      if (tail) salary = toNumber(tail[1]);
      break;
    }
  }
  if (!payDate) {
    const paid = lines.join('\n').match(new RegExp(`(?:Payment Date|Pay Date|Check Date)[^\\n]*?${DATE}`, 'i'));
    if (paid) payDate = toIso(paid[1], paid[2], paid[3]);
  }
  if (!periods) {
    const kind = lines.join(' ').match(/\b(Weekly|Bi-?weekly|Semi-?monthly|Monthly)\b/i);
    if (kind) periods = PERIODS[kind[1].toLowerCase()] ?? null;
  }

  let section = '';
  let gross = null;
  const retirement = { current: 0, ytd: 0 };
  const hsa = { current: 0, ytd: 0 };
  const items = [];
  for (const line of lines) {
    const header = line.match(SECTION);
    if (header && !/\d/.test(line)) {
      section = header[1].toLowerCase();
      continue;
    }
    const row = amountsLine(line);
    if (!row || !row.label) continue;
    const [current, ytd] = row.numbers.length >= 2 ? row.numbers.slice(-2) : [0, row.numbers[0]];
    if (/^Gross (Earnings|Pay)$/i.test(row.label) && gross === null) gross = { current, ytd };
    const deduction = /deduction/.test(section) || /employer/.test(section);
    if (!deduction) continue;
    const kind = RETIREMENT.test(row.label) ? 'retirement' : HSA.test(row.label) ? 'hsa' : null;
    if (!kind) continue;
    const target = kind === 'retirement' ? retirement : hsa;
    target.current = round2(target.current + current);
    target.ytd = round2(target.ytd + ytd);
    items.push({ label: row.label, kind, current, ytd, employer: /employer/.test(section) });
  }
  if (!payDate || !gross) return null;
  return { payDate, periodStart, periodEnd, periods: periods ?? 26, salary, gross, retirement, hsa, items };
}

// ── Saved payslips and the employer match ───────────────────────────────────────
const PAYSLIPS_KEY = 'payroll_payslips';
const MATCH_KEY = 'payroll_match_rules';

const readJson = async (db, key, fallback) => {
  await bootstrapSchema(db);
  const [row] = await queryRows(db, 'SELECT value FROM app_settings WHERE key = ?;', binds(key));
  try {
    return row ? JSON.parse(row.value) : fallback;
  } catch {
    return fallback;
  }
};
const writeJson = async (db, key, value) => {
  await bootstrapSchema(db);
  if (value === null) await db.exec('DELETE FROM app_settings WHERE key = ?;', binds(key));
  else {
    await db.exec(
      'INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value;',
      binds(key, JSON.stringify(value)),
    );
  }
  await saveDbToBrowser(db);
};

/** Saved payslips, oldest first. */
export async function getPayslips(db) {
  const list = await readJson(db, PAYSLIPS_KEY, []);
  return Array.isArray(list) ? list.filter((p) => p?.payDate && p?.gross).sort((a, b) => a.payDate.localeCompare(b.payDate)) : [];
}

/** Saves a parsed payslip, replacing one with the same pay date. */
export async function savePayslip(db, payslip) {
  if (!payslip?.payDate || !payslip?.gross) throw new Error('That payslip has no pay date or gross pay.');
  const list = (await getPayslips(db)).filter((p) => p.payDate !== payslip.payDate);
  const { payDate, periodStart, periodEnd, periods, salary, gross, retirement, hsa } = payslip;
  await writeJson(db, PAYSLIPS_KEY, [...list, { payDate, periodStart, periodEnd, periods, salary, gross, retirement, hsa }]);
}

export async function deletePayslip(db, payDate) {
  const list = (await getPayslips(db)).filter((p) => p.payDate !== payDate);
  await writeJson(db, PAYSLIPS_KEY, list.length ? list : null);
}

/**
 * The employer's match over time: [{ from, rate, upTo, guaranteed }] in percent. It pays
 * `rate`% of what you put in, on up to `upTo`% of pay, plus `guaranteed`% of pay regardless.
 */
export async function getMatchRules(db) {
  const rules = await readJson(db, MATCH_KEY, []);
  return Array.isArray(rules) ? rules.filter((r) => /^\d{4}-\d{2}-\d{2}$/.test(r?.from)).sort((a, b) => a.from.localeCompare(b.from)) : [];
}

export async function setMatchRules(db, rules) {
  const clean = (rules ?? []).map((r) => {
    const num = (v) => (String(v ?? '').trim() === '' ? 0 : Number(String(v).replace(/[%\s]/g, '')));
    const rule = { from: String(r.from || '').trim(), rate: num(r.rate), upTo: num(r.upTo), guaranteed: num(r.guaranteed) };
    if (!/^\d{4}-\d{2}-\d{2}$/.test(rule.from)) throw new Error('Each match needs the date it started.');
    if (![rule.rate, rule.upTo, rule.guaranteed].every((v) => Number.isFinite(v) && v >= 0 && v <= 200)) {
      throw new Error('Enter the match as percents, like 50 and 8.');
    }
    return rule;
  });
  await writeJson(db, MATCH_KEY, clean.length ? clean : null);
}

// ── What payroll adds ───────────────────────────────────────────────────────────
const ruleOn = (rules, date) => [...rules].reverse().find((r) => r.from <= date) ?? null;

/** The employer's match on an amount of pay and what you put in from it. */
export function matchOn(rules, date, pay, contributed) {
  const rule = ruleOn(rules, date);
  if (!rule || !(pay > 0)) return 0;
  const yourShare = Math.min(contributed / pay, rule.upTo / 100);
  return round2(pay * yourShare * (rule.rate / 100) + pay * (rule.guaranteed / 100));
}

/**
 * What payroll saves a month, from the latest payslip: your retirement and HSA deductions
 * and the match on that paycheck, at its pay frequency. Null without a payslip.
 */
export function payrollPerMonth(payslips, rules) {
  const latest = payslips[payslips.length - 1];
  if (!latest) return null;
  const perMonth = (latest.periods ?? 26) / 12;
  const match = matchOn(rules, latest.payDate, latest.gross.current, latest.retirement.current);
  return {
    asOf: latest.payDate,
    retirement: round2(latest.retirement.current * perMonth),
    hsa: round2(latest.hsa.current * perMonth),
    match: round2(match * perMonth),
    total: round2((latest.retirement.current + latest.hsa.current + match) * perMonth),
  };
}

/**
 * Each year's totals from the latest payslip saved for it (its year-to-date column), with
 * the match worked out on them. `complete` when that payslip is from late December.
 */
export function payrollByYear(payslips, rules) {
  const byYear = new Map();
  for (const p of payslips) byYear.set(p.payDate.slice(0, 4), p);
  return [...byYear.entries()].map(([year, p]) => {
    const match = matchOn(rules, p.payDate, p.gross.ytd, p.retirement.ytd);
    return {
      year: Number(year),
      asOf: p.payDate,
      complete: p.payDate >= `${year}-12-15`,
      gross: p.gross.ytd,
      retirement: p.retirement.ytd,
      hsa: p.hsa.ytd,
      match,
      total: round2(p.retirement.ytd + p.hsa.ytd + match),
    };
  });
}
