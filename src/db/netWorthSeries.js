// Turns recorded net worth points into the series the Net worth tab charts: totals per
// category, changes between two dates, and one account's balances over time. Pure functions.
import { round2 } from './sql.js';

/**
 * The category bands, in stacking order, with fixed colors so a band keeps its color.
 * `debt` bands stack below zero and the rest above it. The chart keeps the two sides in
 * separate stacks, so a debt that is $0 on some dates stays at zero instead of jumping to
 * the top of the assets.
 */
export const BANDS = [
  { key: 'Cash equivalents', color: '#00b894' },
  { key: 'Investments', color: '#257de0' },
  { key: 'Real estate', color: '#f47230' },
  { key: 'Other assets', color: '#6a4ce2' },
  { key: 'Outside Fidelity', color: '#ee7fac' },
  { key: 'Credit cards', color: '#ec4647', debt: true },
  { key: 'Loans', color: '#f2a600', debt: true },
  { key: 'Other debts', color: '#008a17', debt: true },
];
const KNOWN = new Set(BANDS.map((b) => b.key));

const bandOf = (group, name) => {
  if (KNOWN.has(name) && name !== 'Outside Fidelity') return name;
  return group === 'liability' ? 'Other debts' : 'Other assets';
};

/** The band an outside account counts in: the category you gave it, or "Outside Fidelity". */
const outsideBand = (point, name) => {
  const chosen = point.outsideCategories?.[name];
  return chosen && KNOWN.has(chosen) ? chosen : 'Outside Fidelity';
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
  for (const [name, value] of Object.entries(point.outsideByAccount ?? {})) add(outsideBand(point, name), value);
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
      const row = accounts.get(key) ?? { key, name, category: outsideBand(point, name), group: value < 0 ? 'liability' : 'asset', before: null, after: null };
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
    const band = outsideBand(point, name);
    if (band === 'Real estate' || band === 'Loans') {
      equity += value;
      continue;
    }
    if (band === 'Investments') invested += value;
    if (!RETIREMENT.test(name)) liquid += value;
  }
  return { liquid: round2(liquid), equity: round2(equity), invested: round2(invested) };
}

/**
 * Net worth with home equity (real estate less loans) taken out of every point. Snapshots
 * that list accounts (or put an outside account under Real estate or Loans) use their own;
 * points between them a straight line from the ones around them, and points before the
 * first or after the last the nearest one's. Points before `since` (when the home was
 * bought) had no home to take out. With no such snapshot, the history comes back as is.
 */
export function withoutHomeEquity(history, { since = null } = {}) {
  const outsideEquity = (p) => Object.keys(p.outsideByAccount ?? {}).some((name) => ['Real estate', 'Loans'].includes(outsideBand(p, name)));
  const known = history
    .filter((p) => p.accounts?.length || outsideEquity(p))
    .map((p) => ({ date: p.date, netWorth: viewTotals(p).equity }));
  if (known.length === 0) return history;
  return history.map((p) => {
    if (since && p.date < since) return p;
    const equity = p.date <= known[0].date ? known[0].netWorth
      : p.date >= known[known.length - 1].date ? known[known.length - 1].netWorth
        : valueOn(known, p.date);
    return { ...p, netWorth: round2(p.netWorth - equity) };
  });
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
export function monthlyChanges(history, savedByMonth = {}, payrollByMonth = {}) {
  if (history.length < 2) return [];
  const months = [];
  let month = history[0].date.slice(0, 7);
  let previous = valueOn(history, monthEnd(month));
  for (month = nextMonth(month); monthEnd(month) <= history[history.length - 1].date; month = nextMonth(month)) {
    const end = valueOn(history, monthEnd(month));
    if (previous !== null && end !== null) {
      const change = round2(end - previous);
      const saved = savedByMonth[month];
      const payroll = payrollByMonth[month];
      months.push({
        month,
        end,
        change,
        saved: saved === undefined ? null : round2(saved),
        payroll: payroll === undefined ? null : round2(payroll),
        growth: saved === undefined ? null : round2(change - saved - (payroll ?? 0)),
      });
    }
    previous = end;
  }
  return months;
}

/** One row per calendar year: where it ended, the change, and its best and worst months. */
export function yearSummaries(history, savedByMonth = {}, payrollByMonth = {}) {
  const months = monthlyChanges(history, savedByMonth, payrollByMonth);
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
    const withPayroll = list.filter((m) => m.payroll !== null);
    const payroll = withPayroll.length ? round2(withPayroll.reduce((s, m) => s + m.payroll, 0)) : null;
    const best = list.reduce((a, b) => (b.change > a.change ? b : a));
    const worst = list.reduce((a, b) => (b.change < a.change ? b : a));
    return {
      year,
      start,
      end,
      change,
      changePct: start !== 0 ? change / Math.abs(start) : null,
      saved,
      payroll,
      growth: saved === null ? null : round2(withSaved.reduce((s, m) => s + m.growth, 0)),
      monthsCovered: list.length,
      best,
      worst,
    };
  }).sort((a, b) => b.year - a.year);
}

// ── Trends, goals and loans ──────────────────────────────────────────────────

const addMonths = (iso, months) => {
  const d = new Date(`${iso}T00:00:00Z`);
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + months);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, last));
  return d.toISOString().slice(0, 10);
};

/**
 * The straight-line pace of a series over its last `months` months, in dollars per month
 * (least squares through the recorded points, so one odd figure doesn't swing it).
 */
export function trendPerMonth(points, months = 12) {
  if (points.length < 2) return null;
  const end = points[points.length - 1].date;
  const start = addMonths(end, -months);
  const recent = points.filter((p) => p.date >= start);
  if (recent.length < 2) return null;
  const xs = recent.map((p) => dayNumber(p.date) / 30.4375);
  const ys = recent.map((p) => p.value);
  const mx = xs.reduce((a, b) => a + b, 0) / xs.length;
  const my = ys.reduce((a, b) => a + b, 0) / ys.length;
  let num = 0;
  let den = 0;
  xs.forEach((x, i) => {
    num += (x - mx) * (ys[i] - my);
    den += (x - mx) ** 2;
  });
  return den === 0 ? null : round2(num / den);
}

/**
 * Where a value at `from` gets to at `perMonth` a month: monthly points up to `months`
 * ahead, and the date it first reaches `target` (null when it never does in that time).
 */
export function project({ from, value, perMonth, target = null, months = 120 }) {
  const points = [];
  // Only a pace that heads toward the target can reach it.
  const heading = target !== null && perMonth !== 0 && Math.sign(target - value) === Math.sign(perMonth);
  for (let m = 1; m <= months; m += 1) {
    const v = round2(value + perMonth * m);
    points.push({ date: addMonths(from, m), value: v });
    if (heading && (perMonth > 0 ? v >= target : v <= target)) {
      return { points, reached: addMonths(from, Math.ceil((target - value) / perMonth)) };
    }
  }
  return { points, reached: null };
}

/** Yearly returns on investments for the slow, middle and fast outlooks, in percent. */
export const DEFAULT_RETURNS = { low: 4, mid: 6, high: 8 };

/**
 * Net worth ahead in three outlooks. Investments grow at each yearly return, compounding
 * monthly, and each month adds that outlook's saving, invested; everything else stays as it
 * is. A saving left null is `baseSaving`, or without it today's pace less what the middle
 * return would have added to your investments (which counts any return above that as saving).
 */
export function growthOutlook({
  from, netWorth, invested, perMonth, returns = DEFAULT_RETURNS, savings = null, baseSaving = null, months = 360, target = null,
}) {
  // `baseSaving`, when known (say from transactions and payslips), replaces the estimate.
  const saving = baseSaving ?? perMonth - (invested * returns.mid) / 1200;
  const rest = netWorth - invested;
  const heading = target !== null && target > netWorth;
  const run = (level) => {
    const r = returns[level] / 1200;
    const add = savings?.[level] ?? saving;
    const points = [];
    let reached = null;
    let grown = invested;
    for (let m = 1; m <= months; m += 1) {
      grown = grown * (1 + r) + add;
      const value = round2(rest + grown);
      const date = addMonths(from, m);
      points.push({ date, value });
      if (heading && reached === null && value >= target) reached = date;
    }
    return { points, reached, saving: round2(add) };
  };
  return { saving: round2(saving), low: run('low'), mid: run('mid'), high: run('high') };
}

const LOAN = /mortgage|loan|heloc/i;

/** What's owed on loans (mortgage and the like) on each snapshot, as a positive number. */
export function loanSeries(history) {
  const points = [];
  for (const p of history) {
    if (p.source !== 'fidelity') continue;
    const loans = (p.accounts ?? []).filter((a) => a.balance !== null && a.group === 'liability'
      && (bandOf(a.group, a.category) === 'Loans' || LOAN.test(a.type)))
      .map((a) => ({ name: a.name, owed: -a.balance }));
    // Outside accounts you put under Loans count too.
    for (const [name, value] of Object.entries(p.outsideByAccount ?? {})) {
      if (value < 0 && outsideBand(p, name) === 'Loans') loans.push({ name, owed: -value });
    }
    if (loans.length === 0) continue;
    points.push({ date: p.date, value: round2(loans.reduce((s, a) => s + a.owed, 0)), accounts: loans });
  }
  return points;
}

/**
 * A loan paid down on schedule: the payment that gives today's principal paydown at this
 * interest rate, applied month by month until the balance is gone.
 */
export function amortize({ from, balance, ratePct, principalPerMonth, months = 600 }) {
  const r = ratePct / 1200;
  const payment = principalPerMonth + balance * r;
  const points = [];
  let owed = balance;
  if (payment <= balance * r) return { points, reached: null, payment: round2(payment) };
  for (let m = 1; m <= months; m += 1) {
    owed = owed * (1 + r) - payment;
    const date = addMonths(from, m);
    points.push({ date, value: round2(Math.max(0, owed)) });
    if (owed < 1) return { points, reached: date, payment: round2(payment) }; // under a dollar is rounding
  }
  return { points, reached: null, payment: round2(payment) };
}

const USUAL_TERMS = [36, 48, 60, 72, 84, 120, 180, 240, 360];
const monthsFrom = (from, to) => {
  const [fy, fm, fd] = from.split('-').map(Number);
  const [ty, tm, td] = to.split('-').map(Number);
  return (ty - fy) * 12 + (tm - fm) + (td >= fd ? 0 : -1);
};

/**
 * The loan's original schedule, worked out from where it started and where it is now.
 * Without `termMonths`, the term is guessed as the shortest usual one (3 to 30 years) that
 * fits; extra principal only shortens a loan, so a fit below a usual term means you're ahead of it.
 * Returns null when there isn't a month of history or the numbers can't be a loan.
 */
export function loanSchedule({ originDate, amount, ratePct, asOf, balance, termMonths: givenTerm = null }) {
  const r = ratePct / 1200;
  const k = monthsFrom(originDate, asOf);
  if (!(r > 0) || !(amount > 0) || k < 1 || !(balance >= 0) || balance >= amount * (1 + r) ** k) return null;
  const growth = (1 + r) ** k;
  // The level payment that would bring the original balance down to today's in k months.
  const paidSoFar = ((amount * growth - balance) * r) / (growth - 1);
  const fitted = paidSoFar > amount * r ? -Math.log(1 - (amount * r) / paidSoFar) / Math.log(1 + r) : Infinity;
  const termMonths = givenTerm || (USUAL_TERMS.find((t) => t >= fitted - 6) ?? null);
  if (termMonths === null) return null;
  const payment = (amount * r) / (1 - (1 + r) ** -termMonths);
  const balanceAt = (m) => Math.max(0, amount * (1 + r) ** m - (payment * ((1 + r) ** m - 1)) / r);
  const scheduled = balanceAt(k);
  // Where on the schedule today's balance sits, in months.
  const onSchedule = balance <= 0 ? termMonths
    : Math.log((payment / r - balance) / (payment / r - amount)) / Math.log(1 + r);
  const points = [];
  for (let m = 0; m <= termMonths; m += 3) points.push({ date: addMonths(originDate, m), value: round2(balanceAt(m)) });
  return {
    termMonths,
    guessed: !givenTerm,
    payment: round2(payment),
    scheduledBalance: round2(scheduled),
    ahead: round2(scheduled - balance),
    monthsAhead: Math.max(0, Math.round(onSchedule - k)),
    payoffDate: addMonths(originDate, termMonths),
    points,
  };
}

// ── Account identity ─────────────────────────────────────────────────────────
/**
 * Older parsers sometimes missed an account's last digits and left them in its type
 * ("Brokerage - 123410 mins ago"), so the same account had two keys. Where every other
 * snapshot agrees on one set of digits for that name and institution, use them (and that
 * type) on the snapshots that lack them. Stored snapshots are left as they are.
 */
export function unifyAccounts(history) {
  const known = new Map();
  for (const p of history) {
    for (const a of p.accounts ?? []) {
      if (!a.mask) continue;
      const id = `${a.name}|${a.institution}`;
      const seen = known.get(id) ?? new Map();
      seen.set(a.mask, a.type);
      known.set(id, seen);
    }
  }
  const fill = (a) => {
    if (a.mask) return a;
    const seen = known.get(`${a.name}|${a.institution}`);
    if (!seen || seen.size !== 1) return a;
    const [[mask, type]] = seen;
    return { ...a, mask, type };
  };
  return history.map((p) => (p.accounts?.some((a) => !a.mask) ? { ...p, accounts: p.accounts.map(fill) } : p));
}

// ── Category overrides ─────────────────────────────────────────────────────────
/** The categories an account can be moved to, by group. */
export const CATEGORY_CHOICES = {
  asset: ['Cash equivalents', 'Investments', 'Real estate', 'Other assets'],
  liability: ['Credit cards', 'Loans', 'Other debts'],
};

/** The key an outside account's category is saved under, beside Fidelity accounts' keys. */
export const outsideKey = (name) => `outside|${name}`;

/** Each point with the categories you gave outside accounts, as `outsideCategories`. */
export function withOutsideCategories(history, overrides) {
  const chosen = Object.fromEntries(Object.entries(overrides ?? {})
    .filter(([key, category]) => key.startsWith('outside|') && KNOWN.has(category))
    .map(([key, category]) => [key.slice('outside|'.length), category]));
  if (Object.keys(chosen).length === 0) return history;
  return history.map((p) => ({ ...p, outsideCategories: chosen }));
}

/**
 * One snapshot with your chosen categories in place of Fidelity's. Each moved account
 * keeps Fidelity's in `fidelityCategory`, and the page's category totals move with it.
 * `overrides` maps accountKey to a category; one in the other group is ignored.
 */
export function applyCategoryOverrides(point, overrides) {
  if (!overrides || !point.accounts?.length) return point;
  const moved = [];
  const accounts = point.accounts.map((a) => {
    const to = overrides[accountKey(a)];
    if (!to || to === a.category || !CATEGORY_CHOICES[a.group]?.includes(to)) return a;
    moved.push({ group: a.group, from: a.category, to, balance: a.balance ?? 0 });
    return { ...a, category: to, fidelityCategory: a.category };
  });
  if (moved.length === 0) return point;
  if (!point.categories?.length) return { ...point, accounts };

  const totals = new Map(point.categories.map((c) => [`${c.group}|${c.name}`, { ...c }]));
  const created = new Set();
  for (const m of moved) {
    const from = totals.get(`${m.group}|${m.from}`);
    if (from) from.total = round2(from.total - m.balance);
    const key = `${m.group}|${m.to}`;
    if (created.has(key)) continue;
    const to = totals.get(key);
    if (to) to.total = round2(to.total + m.balance);
    else {
      // A category the page had no total for: total up every account now in it, once.
      const sum = accounts.filter((a) => a.group === m.group && a.category === m.to).reduce((s, a) => s + (a.balance ?? 0), 0);
      totals.set(key, { group: m.group, name: m.to, total: round2(sum) });
      created.add(key);
    }
  }
  // Drop a category the moves emptied out.
  const categories = [...totals.values()].filter((c) => (
    Math.abs(c.total) >= 0.005 || accounts.some((a) => a.group === c.group && a.category === c.name)
  ));
  return { ...point, categories, accounts };
}
