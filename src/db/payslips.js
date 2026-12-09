// Payslips pasted from a payroll site, for the saving that never reaches your bank
// account: pre-tax retirement, HSA and the employer's match. Parsing is pure; storage
// lives in app_settings.
import { bootstrapSchema } from '../dbQueries.js';
import { binds, queryRows, round2 } from './sql.js';
import { readJsonSetting, writeJsonSetting } from './settings.js';
import { todayIso } from '../dates.js';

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
// Earnings the employer match isn't paid on: reimbursements (tuition, expenses), recognition
// gifts, and imputed income like group life. Salary, bonuses and awards are matched.
// Bonus pay and the 401(k) deferral taken from it ("STB Def 401k", "Bonus Def 401k"): the
// deferral rate on a bonus can differ from the one on salary, so each is matched on its own.
const BONUS = /\b(stb|bonus|lstip|stip|incentive|award)\b/i;
const NOT_MATCHED = /\b(reimb\w*|tuition|expense|relocation|recognition|gift|group life|imputed|severance)\b/i;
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
  const summary = {};
  const SUMMARY = {
    'imputed earnings': 'imputed', 'pretax deductions': 'pretax', 'employee tax deductions': 'taxes', 'nonpayroll payment': 'nonpayroll', 'net payment': 'net', 'net pay': 'net',
  };
  const retirement = { current: 0, ytd: 0 };
  const hsa = { current: 0, ytd: 0 };
  let matchablePay = null;
  let bonus = null;
  const addTo = (target, current, ytd) => ({ current: round2((target?.current ?? 0) + current), ytd: round2((target?.ytd ?? 0) + ytd) });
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
    if (section === 'earnings' && !NOT_MATCHED.test(row.label)) {
      matchablePay = addTo(matchablePay, current, ytd);
      if (BONUS.test(row.label)) bonus = { pay: addTo(bonus?.pay, current, ytd), retirement: bonus?.retirement ?? { current: 0, ytd: 0 } };
    }
    if (section === 'summary') {
      const key = /^After Tax Deductions/i.test(row.label) ? 'afterTax' : SUMMARY[row.label.toLowerCase()];
      if (key && summary[key] === undefined) summary[key] = current;
    }
    const deduction = /deduction/.test(section) || /employer/.test(section);
    if (!deduction) continue;
    const kind = RETIREMENT.test(row.label) ? 'retirement' : HSA.test(row.label) ? 'hsa' : null;
    if (!kind) continue;
    const target = kind === 'retirement' ? retirement : hsa;
    target.current = round2(target.current + current);
    target.ytd = round2(target.ytd + ytd);
    items.push({ label: row.label, kind, current, ytd, employer: /employer/.test(section) });
    if (kind === 'retirement' && !/employer/.test(section) && BONUS.test(row.label)) {
      bonus = { pay: bonus?.pay ?? { current: 0, ytd: 0 }, retirement: addTo(bonus?.retirement, current, ytd) };
    }
  }
  if (!payDate || !gross) return null;
  // Net pay should be gross less imputed income, deductions and taxes, plus any
  // non-payroll payment (an expense paid with the check); null when the summary isn't
  // there to check.
  const balanced = summary.net === undefined ? null
    : Math.abs(gross.current - (summary.imputed ?? 0) - (summary.pretax ?? 0) - (summary.taxes ?? 0) - (summary.afterTax ?? 0)
      + (summary.nonpayroll ?? 0) - summary.net) < 0.02;
  return {
    payDate, periodStart, periodEnd, periods: periods ?? 26, salary, gross, retirement, hsa,
    // Pay the match is figured on (earnings less reimbursements and imputed income) when the
    // payslip lists earnings; null otherwise.
    matchablePay,
    // Bonus pay and the deferral from it, matched apart from salary; null without a bonus line.
    bonus,
    net: summary.net ?? null,
    // For where the pay went: taxes, and imputed income (in gross but never paid).
    taxes: summary.taxes ?? null,
    imputed: summary.imputed ?? 0,
    balanced, items,
  };
}

// Plain string order, so "2023-03-03#2" sorts before "2023-03-10" (localeCompare
// skips the punctuation and doesn't).
const byId = (a, b) => {
  const x = a.id ?? a.payDate;
  const y = b.id ?? b.payDate;
  return x < y ? -1 : x > y ? 1 : 0;
};

const PAGE_ONE = /^(?:Payslip\s*)?Page:?\s*1\s+of\s+\d+/i;

/**
 * Many payslips pasted or loaded at once, split where each one's first page starts.
 * Returns the ones that read, oldest first, and how many pieces didn't.
 */
export function parsePayslips(text) {
  const lines = String(text || '').replace(/\r\n?/g, '\n').split('\n');
  const chunks = [];
  let current = [];
  for (const line of lines) {
    if (PAGE_ONE.test(line.trim()) && current.some((l) => l.trim())) {
      chunks.push(current.join('\n'));
      current = [];
    }
    current.push(line);
  }
  if (current.some((l) => l.trim())) chunks.push(current.join('\n'));
  const byDate = new Map();
  let unread = 0;
  for (const chunk of chunks) {
    const slip = parsePayslip(chunk);
    if (!slip) unread += 1;
    else {
      // Two runs on one date (a bonus and a regular check): keep them apart.
      let key = slip.payDate;
      for (let n = 2; byDate.has(key); n += 1) key = `${slip.payDate}#${n}`;
      byDate.set(key, { ...slip, id: key });
    }
  }
  return { payslips: [...byDate.values()].sort(byId), unread };
}

/**
 * Problems worth a look in a run of payslips: one whose summary doesn't add up, and one
 * whose year-to-date figures don't follow from the payslip before it (a missing payslip,
 * or a misread number).
 */
export function checkPayslips(payslips) {
  const sorted = [...payslips].sort(byId);
  const issues = [];
  let previous = null;
  for (const p of sorted) {
    if (p.balanced === false) issues.push({ payDate: p.payDate, problem: "Its summary doesn't add up to the net payment." });
    if (previous && previous.payDate.slice(0, 4) === p.payDate.slice(0, 4)) {
      const off = ['gross', 'retirement', 'hsa'].filter((k) => Math.abs(previous[k].ytd + p[k].current - p[k].ytd) >= 0.02);
      if (off.length) issues.push({ payDate: p.payDate, problem: `Year to date ${off.join(', ')} doesn't follow from the payslip before it; one may be missing.` });
    }
    previous = p;
  }
  return issues;
}

// ── Saved payslips and the employer match ───────────────────────────────────────
const PAYSLIPS_KEY = 'payroll_payslips';
const MATCH_KEY = 'payroll_match_rules';
const EMPLOYER_HSA_KEY = 'payroll_employer_hsa';

/** Saved payslips, oldest first. */
export async function getPayslips(db) {
  const list = await readJsonSetting(db, PAYSLIPS_KEY, []);
  return Array.isArray(list)
    ? list.filter((p) => p?.payDate && p?.gross).map((p) => ({ ...p, id: p.id ?? p.payDate })).sort(byId)
    : [];
}

const stored = ({ id, payDate, periodStart, periodEnd, periods, salary, gross, retirement, hsa, net = null, taxes = null, imputed = 0, matchablePay = null, bonus = null }) => ({
  id: id ?? payDate, payDate, periodStart, periodEnd, periods, salary, gross, retirement, hsa, net, taxes, imputed, matchablePay, bonus,
});

/**
 * The pay the employer match is figured on: salary, bonuses and awards, but not
 * reimbursements like tuition or imputed income. Payslips saved before it was kept fall
 * back to gross pay.
 */
export const matchPay = (p, which = 'current') => (p.matchablePay ? p.matchablePay[which] : p.gross[which]);

/** Saves parsed payslips, each replacing one with the same id (its pay date, or date#n). */
export async function savePayslips(db, payslips) {
  if (!payslips.length) return;
  if (payslips.some((p) => !p?.payDate || !p?.gross)) throw new Error('A payslip has no pay date or gross pay.');
  const incoming = payslips.map(stored);
  const ids = new Set(incoming.map((p) => p.id));
  const kept = (await getPayslips(db)).filter((p) => !ids.has(p.id));
  await writeJsonSetting(db, PAYSLIPS_KEY, [...kept, ...incoming]);
}

export const savePayslip = (db, payslip) => savePayslips(db, [payslip]);

export async function deletePayslip(db, id) {
  const list = (await getPayslips(db)).filter((p) => p.id !== id);
  await writeJsonSetting(db, PAYSLIPS_KEY, list.length ? list : null);
}

/**
 * The employer's match over time: [{ from, rate, upTo, guaranteed }] in percent. It pays
 * `rate`% of what you put in, on up to `upTo`% of pay, plus `guaranteed`% of pay regardless.
 * `paid` says when the guaranteed share lands: with each paycheck, or as one deposit the
 * next January.
 */
export async function getMatchRules(db) {
  const rules = await readJsonSetting(db, MATCH_KEY, []);
  return Array.isArray(rules) ? rules.filter((r) => /^\d{4}-\d{2}-\d{2}$/.test(r?.from)).sort((a, b) => a.from.localeCompare(b.from)) : [];
}

export async function setMatchRules(db, rules) {
  const clean = (rules ?? []).map((r) => {
    const num = (v) => (String(v ?? '').trim() === '' ? 0 : Number(String(v).replace(/[%\s]/g, '')));
    const rule = {
      from: String(r.from || '').trim(), rate: num(r.rate), upTo: num(r.upTo), guaranteed: num(r.guaranteed),
      paid: r.paid === 'january' ? 'january' : 'paycheck',
    };
    if (!/^\d{4}-\d{2}-\d{2}$/.test(rule.from)) throw new Error('Each match needs the date it started.');
    if (![rule.rate, rule.upTo, rule.guaranteed].every((v) => Number.isFinite(v) && v >= 0 && v <= 200)) {
      throw new Error('Enter the match as percents, like 50 and 8.');
    }
    return rule;
  });
  await writeJsonSetting(db, MATCH_KEY, clean.length ? clean : null);
}

/**
 * The employer's own HSA contribution: one lump sum each January, by year ({ '2026': 600 }).
 * It isn't a paycheck deduction, so payslips don't carry it.
 */
export async function getEmployerHsa(db) {
  const saved = await readJsonSetting(db, EMPLOYER_HSA_KEY, {});
  if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return {};
  return Object.fromEntries(Object.entries(saved).filter(([y, v]) => /^\d{4}$/.test(y) && Number(v) > 0).map(([y, v]) => [y, Number(v)]));
}

export async function setEmployerHsa(db, byYear) {
  const clean = {};
  for (const [year, value] of Object.entries(byYear ?? {})) {
    const y = String(year).trim();
    const text = String(value ?? '').replace(/[$,\s]/g, '');
    if (!y && !text) continue;
    if (!/^\d{4}$/.test(y)) throw new Error('Enter the year, like 2026.');
    const amount = text === '' ? 0 : Number(text);
    if (!Number.isFinite(amount) || amount < 0) throw new Error('Enter the HSA amount in dollars, like 600.');
    if (amount > 0) clean[y] = round2(amount);
  }
  await writeJsonSetting(db, EMPLOYER_HSA_KEY, Object.keys(clean).length ? clean : null);
}

/** The employer HSA lump sums by the month they land (each January). */
export const employerHsaByMonth = (employerHsa = {}) => Object.fromEntries(
  Object.entries(employerHsa).filter(([, v]) => v > 0).map(([year, v]) => [`${year}-01`, v]),
);

// ── What payroll adds ───────────────────────────────────────────────────────────
const ruleOn = (rules, date) => [...rules].reverse().find((r) => r.from <= date) ?? null;

/**
 * The employer's match on an amount of pay, split into the part matching what you put in
 * and the guaranteed part, with the month the guaranteed part is deposited.
 */
export function matchParts(rules, date, pay, contributed) {
  const rule = ruleOn(rules, date);
  if (!rule || !(pay > 0)) return { matched: 0, guaranteed: 0, guaranteedMonth: date.slice(0, 7) };
  const yourShare = Math.min(contributed / pay, rule.upTo / 100);
  return {
    matched: round2(pay * yourShare * (rule.rate / 100)),
    guaranteed: round2(pay * (rule.guaranteed / 100)),
    guaranteedMonth: rule.paid === 'january' ? `${Number(date.slice(0, 4)) + 1}-01` : date.slice(0, 7),
  };
}

/**
 * The match on one payslip (or its year to date): salary at your salary deferral rate and any
 * bonus at your bonus deferral rate, each capped by the rule, added together.
 */
export function slipMatchParts(rules, p, which = 'current') {
  const pay = matchPay(p, which);
  const contributed = p.retirement[which];
  const bonusPay = p.matchablePay && p.bonus ? p.bonus.pay[which] : 0;
  const bonusContributed = p.matchablePay && p.bonus ? p.bonus.retirement[which] : 0;
  const regular = matchParts(rules, p.payDate, pay - bonusPay, contributed - bonusContributed);
  if (!bonusPay && !bonusContributed) return regular;
  const extra = matchParts(rules, p.payDate, bonusPay, bonusContributed);
  return {
    matched: round2(regular.matched + extra.matched),
    guaranteed: round2(regular.guaranteed + extra.guaranteed),
    guaranteedMonth: regular.guaranteedMonth,
  };
}

/** The employer's match on an amount of pay and what you put in from it. */
export function matchOn(rules, date, pay, contributed) {
  const { matched, guaranteed } = matchParts(rules, date, pay, contributed);
  return round2(matched + guaranteed);
}

/**
 * What payroll saves a month, from the latest payslip: your retirement and HSA deductions
 * and the match on that paycheck, at its pay frequency. Null without a payslip.
 */
export function payrollPerMonth(payslips, rules, employerHsa = {}) {
  // The latest regular paycheck (an off-cycle bonus run would skew a monthly rate).
  const latest = [...payslips].reverse().find((p) => p.retirement.current > 0 || p.hsa.current > 0) ?? payslips[payslips.length - 1];
  if (!latest) return null;
  const perMonth = (latest.periods ?? 26) / 12;
  const latestMatch = slipMatchParts(rules, latest);
  const match = round2(latestMatch.matched + latestMatch.guaranteed);
  // The employer's January HSA lump for the latest payslip's year, spread over the year.
  const employerHsaMonthly = round2((employerHsa[latest.payDate.slice(0, 4)] ?? 0) / 12);
  return {
    asOf: latest.payDate,
    retirement: round2(latest.retirement.current * perMonth),
    hsa: round2(latest.hsa.current * perMonth),
    match: round2(match * perMonth),
    employerHsa: employerHsaMonthly,
    total: round2((latest.retirement.current + latest.hsa.current + match) * perMonth + employerHsaMonthly),
  };
}

/**
 * Each year's totals from the latest payslip saved for it (its year-to-date column), with
 * the match. `complete` when that payslip is from late December.
 */
export function payrollByYear(payslips, rules, today = todayIso(), employerHsa = {}) {
  const byYear = new Map();
  for (const p of payslips) byYear.set(p.payDate.slice(0, 4), [...(byYear.get(p.payDate.slice(0, 4)) ?? []), p]);
  return [...byYear.entries()].map(([year, slips]) => {
    const p = slips[slips.length - 1];
    // With every paycheck of the year saved, the match is added up paycheck by paycheck,
    // so a rule that changed mid-year applies only from its date. Otherwise it's worked
    // out on the latest payslip's year-to-date figures.
    const paid = round2(slips.reduce((sum, s) => sum + s.gross.current, 0));
    const everyPaycheck = Math.abs(paid - p.gross.ytd) <= Math.max(1, p.gross.ytd * 0.005);
    const parts = everyPaycheck
      ? slips.map((s) => slipMatchParts(rules, s))
      : [slipMatchParts(rules, p, 'ytd')];
    const match = round2(parts.reduce((sum, m) => sum + m.matched + m.guaranteed, 0));
    const pendingMonth = parts[parts.length - 1].guaranteedMonth;
    return {
      // A guaranteed share paid the next January that hasn't arrived yet.
      pending: round2(parts.filter((m) => m.guaranteedMonth > today.slice(0, 7)).reduce((sum, m) => sum + m.guaranteed, 0)),
      pendingMonth,
      year: Number(year),
      asOf: p.payDate,
      complete: p.payDate >= `${year}-12-15`,
      gross: p.gross.ytd,
      retirement: p.retirement.ytd,
      hsa: p.hsa.ytd,
      match,
      employerHsa: employerHsa[year] ?? 0,
      total: round2(p.retirement.ytd + p.hsa.ytd + match + (employerHsa[year] ?? 0)),
    };
  });
}

/**
 * What payroll saved in each calendar month (retirement, HSA, match and the employer's
 * January HSA lump), by pay date. A guaranteed share paid the next January is counted in
 * that January.
 */
export function payrollByMonth(payslips, rules, employerHsa = {}) {
  const months = {};
  const add = (month, amount) => {
    months[month] = round2((months[month] ?? 0) + amount);
  };
  for (const [month, amount] of Object.entries(employerHsaByMonth(employerHsa))) add(month, amount);
  for (const p of payslips) {
    const parts = slipMatchParts(rules, p);
    add(p.payDate.slice(0, 7), p.retirement.current + p.hsa.current + parts.matched);
    if (parts.guaranteed) add(parts.guaranteedMonth, parts.guaranteed);
  }
  return months;
}

/**
 * The employer's money alone (match and January HSA lump), by the month it's paid: the
 * share of payroll saving that isn't from your own pay.
 */
export function matchByMonth(payslips, rules, employerHsa = {}) {
  const months = {};
  const add = (month, amount) => {
    if (amount) months[month] = round2((months[month] ?? 0) + amount);
  };
  for (const [month, amount] of Object.entries(employerHsaByMonth(employerHsa))) add(month, amount);
  for (const p of payslips) {
    const parts = slipMatchParts(rules, p);
    add(p.payDate.slice(0, 7), parts.matched);
    add(parts.guaranteedMonth, parts.guaranteed);
  }
  return months;
}

/**
 * What payslips take out of pay that isn't saving (taxes, benefits and other deductions),
 * by pay month. With the payroll saving and the take-home pay that reaches the bank it adds
 * back up to gross pay plus the match, for a gross savings rate. Payslips saved before taxes
 * were kept are left out and counted in `missing`.
 */
export function withheldByMonth(payslips) {
  const months = {};
  let missing = 0;
  for (const p of payslips) {
    if (p.taxes === null || p.taxes === undefined || p.net === null || p.net === undefined) {
      missing += 1;
      continue;
    }
    const pay = p.gross.current - (p.imputed ?? 0);
    const withheld = pay - p.retirement.current - p.hsa.current - p.net;
    const month = p.payDate.slice(0, 7);
    months[month] = round2((months[month] ?? 0) + withheld);
  }
  return { months, missing };
}

/**
 * Where the pay went, by month (`by: 'month'`) or year: pay (gross less imputed income),
 * taxes, retirement, HSA, other deductions (benefits and the rest) and net pay, plus the
 * match (and `matchLater`, its guaranteed share that lands the next January). Payslips
 * saved before taxes were kept are left out and counted in `missing`.
 */
export function paycheckBreakdown(payslips, rules, { by = 'month' } = {}) {
  const rows = new Map();
  let missing = 0;
  for (const p of payslips) {
    if (p.taxes === null || p.taxes === undefined || p.net === null || p.net === undefined) {
      missing += 1;
      continue;
    }
    const key = by === 'year' ? p.payDate.slice(0, 4) : p.payDate.slice(0, 7);
    const row = rows.get(key) ?? { key, paychecks: 0, pay: 0, taxes: 0, retirement: 0, hsa: 0, other: 0, net: 0, match: 0, matchLater: 0 };
    const pay = p.gross.current - (p.imputed ?? 0);
    row.paychecks += 1;
    row.pay += pay;
    row.taxes += p.taxes;
    row.retirement += p.retirement.current;
    row.hsa += p.hsa.current;
    row.net += p.net;
    // Whatever's left: benefits, insurance and other deductions.
    row.other += pay - p.taxes - p.retirement.current - p.hsa.current - p.net;
    // The match each paycheck earns; a guaranteed share paid the next January is counted
    // here too, and also kept in `matchLater` so it can be told apart.
    const parts = slipMatchParts(rules, p);
    row.match += parts.matched + parts.guaranteed;
    if (parts.guaranteedMonth !== p.payDate.slice(0, 7)) row.matchLater += parts.guaranteed;
    rows.set(key, row);
  }
  const list = [...rows.values()]
    .sort((a, b) => (a.key < b.key ? -1 : 1))
    .map((row) => Object.fromEntries(Object.entries(row).map(([k, v]) => [k, typeof v === 'number' && k !== 'paychecks' ? round2(v) : v])));
  return { rows: list, missing };
}

/**
 * Pairs each payslip's net pay with a deposit of the same amount in your transactions
 * within a week of the pay date. Returns the pairs and the payslips with none.
 */
export function matchDeposits(payslips, deposits) {
  const used = new Set();
  const day = (iso) => Date.parse(`${iso}T00:00:00Z`) / 86_400_000;
  const matched = [];
  const unmatched = [];
  for (const p of payslips) {
    if (!(p.net > 0)) continue;
    const hit = deposits.find((d) => !used.has(d.id) && Math.abs(d.amount - p.net) < 0.01 && Math.abs(day(d.date) - day(p.payDate)) <= 7);
    if (hit) {
      used.add(hit.id);
      matched.push({ payDate: p.payDate, depositId: hit.id, date: hit.date });
    } else unmatched.push(p.payDate);
  }
  return { matched, unmatched };
}

/** The date of your first transaction, or null without any. */
export async function getFirstTransactionDate(db) {
  await bootstrapSchema(db);
  const [row] = await queryRows(db, 'SELECT MIN(date) AS first FROM transactions WHERE is_hidden = 0;');
  return row?.first ? String(row.first).slice(0, 10) : null;
}

/** Deposits in your transactions that could be paychecks: credits over $100 in a date range. */
export async function getDeposits(db, { start, end }) {
  await bootstrapSchema(db);
  const rows = await queryRows(db, 'SELECT id, date, amount FROM transactions WHERE amount > 100 AND date BETWEEN ? AND ?;', binds(start, end));
  return rows.map((r) => ({ id: Number(r.id), date: r.date, amount: Number(r.amount) }));
}
