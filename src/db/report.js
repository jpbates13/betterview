// Everything betterview knows about one stretch of time, gathered for an export (the
// Excel workbook and the PDF summary). Reads only; uses the same rules as the pages.
import { getAnalyticsSettingsConfig, getCategoryNetSpending, getSpendingTrend, getTransactions } from '../dbQueries.js';
import { detectRecurringCharges, getTagSummary, savingsRate } from './features.js';
import {
  addOutsideAccounts, getCategoryOverrides, getLoanOrigin, getLoanRate, getNetWorthGoal, getNetWorthHistory, getOutsideAccounts,
} from './netWorth.js';
import {
  applyCategoryOverrides, bandTotals, loanSchedule, loanSeries, monthlyChanges, unifyAccounts, valueOn, viewTotals, withOutsideCategories,
} from './netWorthSeries.js';
import { getMatchRules, getPayslips, matchParts, paycheckBreakdown, payrollByMonth } from './payslips.js';
import { round2 } from './sql.js';
import { transactionStatus } from '../transactionsCsv.js';
import { todayIso } from '../dates.js';

/**
 * Net worth history as the Net worth tab shows it: your category choices laid over the
 * Fidelity snapshots, and the accounts outside Fidelity added on.
 */
export async function getNetWorthView(db) {
  const overrides = await getCategoryOverrides(db);
  const history = unifyAccounts(await getNetWorthHistory(db)).map((p) => applyCategoryOverrides(p, overrides));
  return { history: withOutsideCategories(addOutsideAccounts(history, await getOutsideAccounts(db)), overrides), overrides };
}

const monthsBetween = (start, end) => {
  const months = [];
  let [y, m] = start.slice(0, 7).split('-').map(Number);
  const last = end.slice(0, 7);
  for (;;) {
    const key = `${y}-${String(m).padStart(2, '0')}`;
    if (key > last) break;
    months.push(key);
    m += 1;
    if (m > 12) { m = 1; y += 1; }
  }
  return months;
};

const sum = (list, get) => round2(list.reduce((s, x) => s + (Number(get(x)) || 0), 0));

/**
 * The report for `start`..`end` (ISO dates, both included). Plain data: every figure is
 * a number or null, every date an ISO string.
 */
export async function buildReport(db, { start, end, today = todayIso() }) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start || '') || !/^\d{4}-\d{2}-\d{2}$/.test(end || '')) throw new Error('Choose a start and end date.');
  if (start > end) throw new Error('The start date is after the end date.');
  const months = monthsBetween(start, end);

  // ── Transactions and spending ──
  const transactions = (await getTransactions(db, { startDate: start, endDate: end }))
    .sort((a, b) => String(a.date).localeCompare(String(b.date)) || Number(a.id) - Number(b.id))
    .map((t) => ({
      id: Number(t.id), date: t.date, description: t.description, merchant: t.merchant ?? '', amount: round2(t.amount),
      account: t.account, category: t.category, status: transactionStatus(t), tags: (t.tags ?? []).join(', '),
      split: t.is_split, rule: t.applied_rule_name ?? '',
    }));
  const trend = new Map((await getSpendingTrend(db, { startDate: start, endDate: end })).map((r) => [r.month, r]));

  const slips = await getPayslips(db);
  const rules = await getMatchRules(db);
  const payrollMonths = payrollByMonth(slips, rules);

  const monthly = months.map((month) => {
    const t = trend.get(month);
    const income = t?.total_income ?? 0;
    const spent = t?.net_expenses ?? 0;
    const payroll = payrollMonths[month] ?? 0;
    return {
      month,
      income,
      grossSpending: t?.gross_expenses ?? 0,
      reimbursed: t?.reimbursed_amount ?? 0,
      spent,
      saved: round2(income - spent),
      payroll,
      savedWithPayroll: round2(income + payroll - spent),
      savingsRate: savingsRate(income, spent),
      savingsRateWithPayroll: savingsRate(income, spent, payroll),
      cashFlow: t?.net_flow ?? 0,
    };
  });
  const income = sum(monthly, (m) => m.income);
  const spent = sum(monthly, (m) => m.spent);
  const payroll = sum(monthly, (m) => m.payroll);

  const categoryRows = await getCategoryNetSpending(db, { startDate: start, endDate: end, byMonth: true });
  const byCategory = new Map();
  for (const row of categoryRows) {
    const c = byCategory.get(row.category) ?? { category: row.category, gross: 0, reimbursed: 0, net: 0, months: {} };
    c.gross = round2(c.gross + row.gross);
    c.reimbursed = round2(c.reimbursed + row.reimbursed);
    c.net = round2(c.net + row.net);
    c.months[row.month] = round2((c.months[row.month] ?? 0) + row.net);
    byCategory.set(row.category, c);
  }
  const categories = [...byCategory.values()]
    .map((c) => ({ ...c, share: spent > 0 ? c.net / spent : null, perMonth: round2(c.net / months.length) }))
    .sort((a, b) => b.net - a.net);

  // Where the money went, by merchant: expenses only, before reimbursements.
  const merchants = [...transactions.filter((t) => t.status === 'Expense').reduce((map, t) => {
    const name = t.merchant || t.description;
    const m = map.get(name) ?? { merchant: name, count: 0, spent: 0 };
    m.count += 1;
    m.spent = round2(m.spent - t.amount);
    return map.set(name, m);
  }, new Map()).values()].sort((a, b) => b.spent - a.spent).slice(0, 25);

  const accounts = [...transactions.reduce((map, t) => {
    const a = map.get(t.account) ?? { account: t.account, count: 0, moneyIn: 0, moneyOut: 0 };
    a.count += 1;
    if (t.amount > 0) a.moneyIn = round2(a.moneyIn + t.amount);
    else a.moneyOut = round2(a.moneyOut - t.amount);
    return map.set(t.account, a);
  }, new Map()).values()].map((a) => ({ ...a, net: round2(a.moneyIn - a.moneyOut) })).sort((a, b) => b.count - a.count);

  // Recurring spending only: a monthly transfer to savings isn't a bill.
  const excluded = ((await getAnalyticsSettingsConfig(db))?.excluded_category_keywords ?? []).map((k) => String(k).toLowerCase()).filter(Boolean);
  const recurring = (await detectRecurringCharges(db, { today }))
    .filter((r) => r.lastDate >= start && r.firstDate <= end && !excluded.some((k) => String(r.category ?? '').toLowerCase().includes(k)))
    .map((r) => ({
      merchant: r.merchant, category: r.category, cadence: r.cadence, typicalAmount: r.typicalAmount, yearlyCost: r.yearlyCost,
      lastDate: r.lastDate, stopped: r.isStopped,
    }));
  const tags = await getTagSummary(db, { startDate: start, endDate: end });

  // ── Payroll ──
  const slipsInRange = slips.filter((p) => p.payDate >= start && p.payDate <= end);
  const payslips = slipsInRange.map((p) => {
    const parts = matchParts(rules, p.payDate, p.gross.current, p.retirement.current);
    return {
      payDate: p.payDate, periodStart: p.periodStart, periodEnd: p.periodEnd, gross: p.gross.current, imputed: p.imputed ?? 0,
      taxes: p.taxes, retirement: p.retirement.current, hsa: p.hsa.current, net: p.net,
      match: round2(parts.matched), guaranteed: round2(parts.guaranteed), guaranteedPaid: parts.guaranteedMonth,
    };
  });
  const payrollTotals = payslips.length ? {
    paychecks: payslips.length,
    gross: sum(payslips, (p) => p.gross),
    taxes: sum(payslips, (p) => p.taxes),
    retirement: sum(payslips, (p) => p.retirement),
    hsa: sum(payslips, (p) => p.hsa),
    net: sum(payslips, (p) => p.net),
    match: sum(payslips, (p) => p.match + p.guaranteed),
  } : null;
  const payByMonth = paycheckBreakdown(slipsInRange, rules).rows;

  // ── Net worth ──
  const { history } = await getNetWorthView(db);
  const covered = history.length > 0 && history[0].date <= end && history[history.length - 1].date >= start;
  // Where it stood as the period began: the day before `start`, like a month's change.
  const dayBefore = new Date(Date.parse(`${start}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
  const nwStart = covered ? valueOn(history, dayBefore < history[0].date ? history[0].date : dayBefore) : null;
  const nwEnd = covered ? valueOn(history, end > history[history.length - 1].date ? history[history.length - 1].date : end) : null;
  const points = history.filter((p) => p.date >= start && p.date <= end).map((p) => ({
    date: p.date, netWorth: p.netWorth, source: p.source, outside: p.outside ?? 0,
  }));
  const snapshot = [...history].reverse().find((p) => p.date <= end && p.accounts?.length) ?? null;
  const snapshotAccounts = snapshot ? [
    ...snapshot.accounts.filter((a) => a.balance !== null).map((a) => ({
      name: a.name, institution: a.institution ?? '', category: a.category, group: a.group, type: a.type ?? '', balance: a.balance,
    })),
    ...Object.entries(snapshot.outsideByAccount ?? {}).map(([name, balance]) => ({
      name, institution: 'Outside Fidelity', category: snapshot.outsideCategories?.[name] ?? 'Outside Fidelity', group: balance < 0 ? 'liability' : 'asset', type: '', balance,
    })),
  ].sort((a, b) => b.balance - a.balance) : [];
  const savedByMonth = Object.fromEntries(monthly.filter((m) => m.income > 0 || m.spent > 0).map((m) => [m.month, m.saved]));
  const changes = monthlyChanges(history, savedByMonth, payrollMonths).filter((m) => months.includes(m.month));

  // ── Loan and goal ──
  const loans = loanSeries(history).filter((p) => p.date <= end);
  const owed = loans[loans.length - 1] ?? null;
  const origin = await getLoanOrigin(db);
  const rate = await getLoanRate(db);
  const schedule = owed && origin && rate !== null
    ? loanSchedule({
      originDate: origin.date, amount: origin.amount, ratePct: rate, asOf: owed.date, balance: owed.value,
      termMonths: origin.termYears ? origin.termYears * 12 : null,
    })
    : null;
  const goal = await getNetWorthGoal(db);

  return {
    start,
    end,
    generated: today,
    months,
    summary: {
      income,
      spent,
      saved: round2(income - spent),
      payroll,
      savingsRate: savingsRate(income, spent),
      savingsRateWithPayroll: payroll > 0 ? savingsRate(income, spent, payroll) : null,
      transactions: transactions.length,
      netWorthStart: nwStart,
      netWorthEnd: nwEnd,
      netWorthChange: nwStart !== null && nwEnd !== null ? round2(nwEnd - nwStart) : null,
    },
    monthly,
    categories,
    merchants,
    accounts,
    recurring,
    tags,
    transactions,
    payroll: { payslips, totals: payrollTotals, byMonth: payByMonth, rules },
    netWorth: {
      // Where the period began (the day before it), then every point in it.
      start: nwStart !== null ? { date: dayBefore < history[0].date ? history[0].date : dayBefore, netWorth: nwStart } : null,
      points,
      changes,
      snapshot: snapshot ? { date: snapshot.date, netWorth: snapshot.netWorth, bands: bandTotals(snapshot), views: viewTotals(snapshot), accounts: snapshotAccounts } : null,
    },
    loan: owed ? {
      asOf: owed.date,
      balance: owed.value,
      rate,
      origin,
      scheduledBalance: schedule?.scheduledBalance ?? null,
      ahead: schedule?.ahead ?? null,
      monthsAhead: schedule?.monthsAhead ?? null,
      payment: schedule?.payment ?? null,
      payoffDate: schedule?.payoffDate ?? null,
    } : null,
    goal: goal ? { ...goal, progress: nwEnd !== null && goal.amount > 0 ? nwEnd / goal.amount : null } : null,
  };
}
