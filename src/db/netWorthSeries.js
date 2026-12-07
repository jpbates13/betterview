// Turns recorded net worth points into the series the Net worth tab charts: totals per
// category, changes between two dates, and one account's balances over time. Pure functions.
import { round2 } from './sql.js';

/** The category bands, in stacking order, with fixed colors so a band keeps its color. */
export const BANDS = [
  { key: 'Cash equivalents', color: '#00b894' },
  { key: 'Investments', color: '#257de0' },
  { key: 'Real estate', color: '#f47230' },
  { key: 'Other assets', color: '#6a4ce2' },
  { key: 'Outside Fidelity', color: '#ee7fac' },
  { key: 'Credit cards', color: '#ec4647' },
  { key: 'Loans', color: '#f2a600' },
  { key: 'Other debts', color: '#008a17' },
];
const KNOWN = new Set(BANDS.map((b) => b.key));

const bandOf = (group, name) => {
  if (KNOWN.has(name) && name !== 'Outside Fidelity') return name;
  return group === 'liability' ? 'Other debts' : 'Other assets';
};

/** A snapshot's totals by band. Accounts fill in a category the page gave no total for. */
export function bandTotals(point) {
  const totals = {};
  const add = (band, value) => { totals[band] = round2((totals[band] ?? 0) + value); };
  const withTotal = new Set();
  for (const c of point.categories ?? []) {
    add(bandOf(c.group, c.name), c.total);
    withTotal.add(`${c.group}|${c.name}`);
  }
  for (const a of point.accounts ?? []) {
    if (a.balance === null || withTotal.has(`${a.group}|${a.category}`)) continue;
    add(bandOf(a.group, a.category), a.balance);
  }
  if (point.outside) add('Outside Fidelity', point.outside);
  return totals;
}

/** Points that have a breakdown, each with a value per band (0 when absent). */
export function categorySeries(history) {
  const rows = history
    .filter((p) => p.source === 'fidelity' && (p.categories?.length || p.accounts?.length))
    .map((p) => ({ date: p.date, netWorth: p.netWorth, ...bandTotals(p) }));
  const used = BANDS.filter((b) => rows.some((r) => Math.abs(r[b.key] ?? 0) >= 0.005));
  return {
    bands: used,
    rows: rows.map((r) => Object.fromEntries([
      ['date', r.date], ['netWorth', r.netWorth], ...used.map((b) => [b.key, r[b.key] ?? 0]),
    ])),
  };
}

export const accountKey = (a) => `${a.name}|${a.mask}|${a.institution}`;

/**
 * What moved net worth between two points: the change in each band, and in each account
 * (an account missing on one side counts from or to zero).
 */
export function changeBetween(from, to) {
  const before = bandTotals(from);
  const after = bandTotals(to);
  const bands = BANDS
    .map((b) => ({ ...b, change: round2((after[b.key] ?? 0) - (before[b.key] ?? 0)) }))
    .filter((b) => Math.abs(b.change) >= 0.005);

  const accounts = new Map();
  const visit = (point, side) => {
    for (const a of point.accounts ?? []) {
      if (a.balance === null) continue;
      const key = accountKey(a);
      const row = accounts.get(key) ?? { key, name: a.name, category: a.category, group: a.group, before: null, after: null };
      row[side] = a.balance;
      accounts.set(key, row);
    }
    for (const [name, value] of Object.entries(point.outsideByAccount ?? {})) {
      const key = `outside|${name}`;
      const row = accounts.get(key) ?? { key, name, category: 'Outside Fidelity', group: value < 0 ? 'liability' : 'asset', before: null, after: null };
      row[side] = value;
      accounts.set(key, row);
    }
  };
  visit(from, 'before');
  visit(to, 'after');
  const accountChanges = [...accounts.values()]
    .map((row) => ({ ...row, change: round2((row.after ?? 0) - (row.before ?? 0)) }))
    .filter((row) => Math.abs(row.change) >= 0.005)
    .sort((a, b) => Math.abs(b.change) - Math.abs(a.change));

  return { total: round2(to.netWorth - from.netWorth), bands, accounts: accountChanges };
}

/** One account's balance on every snapshot that lists it, oldest first. */
export function accountSeries(history, key) {
  const points = [];
  for (const p of history) {
    if (key.startsWith('outside|')) {
      const value = p.outsideByAccount?.[key.slice('outside|'.length)];
      if (value !== undefined) points.push({ date: p.date, balance: value });
      continue;
    }
    const account = (p.accounts ?? []).find((a) => accountKey(a) === key);
    if (account && account.balance !== null) points.push({ date: p.date, balance: account.balance });
  }
  return points;
}

/** Start of a chart range ending at `end` (ISO), or null for everything. */
export function rangeStart(end, key) {
  const d = new Date(`${end}T00:00:00Z`);
  const months = { '1m': 1, '3m': 3, '6m': 6, '1y': 12, '3y': 36, '5y': 60 }[key];
  if (key === 'ytd') return `${end.slice(0, 4)}-01-01`;
  if (!months) return null;
  d.setUTCMonth(d.getUTCMonth() - months);
  return d.toISOString().slice(0, 10);
}

// ── Other ways to count net worth ────────────────────────────────────────────

// Accounts you can't spend without penalty: retirement plans, IRAs, HSAs, pensions.
const RETIREMENT = /\b(401\s?\(?k\)?|403\s?\(?b\)?|457|IRA|Roth|SEP|SIMPLE|HSA|pension|retirement|defined (?:contribution|benefit)s?)\b/i;
export const isRetirementAccount = (a) => RETIREMENT.test(`${a.name} ${a.type}`);

/**
 * A snapshot counted three more ways: liquid (cash, taxable investments and other non-home
 * assets less cards and other short debts; no retirement accounts, home or mortgage),
 * home equity (real estate less loans) and investments (everything invested, retirement too).
 */
export function viewTotals(point) {
  let liquid = 0;
  let equity = 0;
  let invested = 0;
  for (const a of point.accounts ?? []) {
    if (a.balance === null) continue;
    const band = bandOf(a.group, a.category);
    if (band === 'Real estate' || band === 'Loans') {
      equity += a.balance;
      continue;
    }
    if (band === 'Investments') invested += a.balance;
    if (!isRetirementAccount(a)) liquid += a.balance;
  }
  for (const [name, value] of Object.entries(point.outsideByAccount ?? {})) {
    if (!RETIREMENT.test(name)) liquid += value;
  }
  return { liquid: round2(liquid), equity: round2(equity), invested: round2(invested) };
}

// ── Month by month ───────────────────────────────────────────────────────────

const dayNumber = (iso) => Date.parse(`${iso}T00:00:00Z`) / 86_400_000;
const monthEnd = (month) => {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
};
const nextMonth = (month) => {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 7);
};

/** Net worth on a date, straight-line between the recorded points around it; null outside them. */
export function valueOn(history, date) {
  if (history.length === 0 || date < history[0].date || date > history[history.length - 1].date) return null;
  const next = history.findIndex((p) => p.date >= date);
  const after = history[next];
  if (after.date === date || next === 0) return after.netWorth;
  const before = history[next - 1];
  const share = (dayNumber(date) - dayNumber(before.date)) / (dayNumber(after.date) - dayNumber(before.date));
  return round2(before.netWorth + (after.netWorth - before.netWorth) * share);
}

/**
 * Each month the history covers from end to end: net worth at its last day and the change
 * from the month before. With `savedByMonth` (income less spending, from transactions) the
 * change splits into what you saved and the rest (markets, home value, payroll retirement
 * contributions and debt principal, which don't show up as saving).
 */
export function monthlyChanges(history, savedByMonth = {}) {
  if (history.length < 2) return [];
  const months = [];
  let month = history[0].date.slice(0, 7);
  let previous = valueOn(history, monthEnd(month));
  for (month = nextMonth(month); monthEnd(month) <= history[history.length - 1].date; month = nextMonth(month)) {
    const end = valueOn(history, monthEnd(month));
    if (previous !== null && end !== null) {
      const change = round2(end - previous);
      const saved = savedByMonth[month];
      months.push({
        month,
        end,
        change,
        saved: saved === undefined ? null : round2(saved),
        growth: saved === undefined ? null : round2(change - saved),
      });
    }
    previous = end;
  }
  return months;
}

/** One row per calendar year: where it ended, the change, and its best and worst months. */
export function yearSummaries(history, savedByMonth = {}) {
  const months = monthlyChanges(history, savedByMonth);
  const years = new Map();
  for (const m of months) {
    const year = Number(m.month.slice(0, 4));
    const row = years.get(year) ?? { year, months: [] };
    row.months.push(m);
    years.set(year, row);
  }
  return [...years.values()].map(({ year, months: list }) => {
    const change = round2(list.reduce((s, m) => s + m.change, 0));
    const end = list[list.length - 1].end;
    const start = round2(end - change);
    const withSaved = list.filter((m) => m.saved !== null);
    const saved = withSaved.length ? round2(withSaved.reduce((s, m) => s + m.saved, 0)) : null;
    const best = list.reduce((a, b) => (b.change > a.change ? b : a));
    const worst = list.reduce((a, b) => (b.change < a.change ? b : a));
    return {
      year,
      start,
      end,
      change,
      changePct: start !== 0 ? change / Math.abs(start) : null,
      saved,
      growth: saved === null ? null : round2(withSaved.reduce((s, m) => s + m.growth, 0)),
      monthsCovered: list.length,
      best,
      worst,
    };
  }).sort((a, b) => b.year - a.year);
}
