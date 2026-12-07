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
