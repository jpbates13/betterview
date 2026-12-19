import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { makeDb } from './testDb.js';
import {
  checkPayslips, deletePayslip, getMatchRules, getPayslips, matchDeposits, matchOn, parsePayslip, parsePayslips,
  paycheckBreakdown, payrollByMonth, payrollByYear, payrollPerMonth, savePayslip, savePayslips, setMatchRules, withheldByMonth, matchPay, matchByMonth, getEmployerHsa, setEmployerHsa,
} from '../src/db/payslips.js';

const text = readFileSync(new URL('./fixtures/payslip.txt', import.meta.url), 'utf8');

describe('parsePayslip', () => {
  it('adds a non-payroll payment back when checking the summary', () => {
    const withExpense = text
      .replace('Net Payment 1,249.00 16,237.00', 'Nonpayroll Payment 100.00 100.00\nNet Payment 1,349.00 16,337.00');
    expect(parsePayslip(withExpense)).toMatchObject({ net: 1349, balanced: true });
  });

  it('reads the dates, pay and what goes to retirement and the HSA', () => {
    const p = parsePayslip(text);
    expect(p).toMatchObject({
      payDate: '2026-06-19', periodStart: '2026-06-01', periodEnd: '2026-06-14', periods: 26, salary: 52000,
      gross: { current: 2000, ytd: 26000 },
      // 401k BeforeTx + Bonus Def 401k + Roth 401k
      retirement: { current: 250, ytd: 3350 },
      hsa: { current: 50, ytd: 650 },
    });
    expect(p.items.map((i) => i.label)).toEqual(['401k BeforeTx', 'HSA', 'Bonus Def 401k', 'Roth 401k']);
    expect(p).toMatchObject({ net: 1249, balanced: true });
  });

  it('copes with tabs and returns null for other text', () => {
    expect(parsePayslip(text.replace(/ (?=[\d,]+\.\d{2})/g, '\t'))?.retirement.ytd).toBe(3350);
    expect(parsePayslip('Net worth $1,000.00')).toBeNull();
  });
});

// The fixture moved to another pay date, with year-to-date figures moved on by one paycheck.
const later = (date, { ytdGross = 28000, ytdRet = 3600 } = {}) => text
  .replace('19-Jun-2026', date)
  .replace('Gross Earnings 2,000.00 26,000.00', `Gross Earnings 2,000.00 ${ytdGross.toLocaleString('en-US')}.00`)
  .replace('401k BeforeTx 200.00 2,600.00', `401k BeforeTx 200.00 ${(ytdRet - 750).toLocaleString('en-US')}.00`)
  .replace('HSA 50.00 650.00', 'HSA 50.00 700.00');

describe('many payslips at once', () => {
  it('splits on each first page, keeps two on one date apart and counts what did not read', () => {
    const all = [later('03-Jul-2026'), text, text, 'Payslip Page: 1 of 1\nnothing here'].join('\n\n');
    const { payslips, unread } = parsePayslips(all);
    expect(payslips.map((p) => p.id)).toEqual(['2026-06-19', '2026-06-19#2', '2026-07-03']);
    expect(unread).toBe(1);
  });

  it('flags summaries that do not add up and year to date that does not follow', () => {
    const [a] = parsePayslips(text).payslips;
    const [b] = parsePayslips(later('03-Jul-2026')).payslips;
    expect(checkPayslips([a, b])).toEqual([]);
    const [gap] = parsePayslips(later('17-Jul-2026', { ytdGross: 30000, ytdRet: 3850 })).payslips;
    expect(checkPayslips([a, gap]).map((i) => i.payDate)).toEqual(['2026-07-17']);
    expect(checkPayslips([{ ...a, balanced: false }])[0].problem).toMatch(/add up/);
    // A second payslip on one date comes before the next date's.
    const [, second] = parsePayslips([text, later('19-Jun-2026')].join('\n')).payslips;
    const [third] = parsePayslips(later('03-Jul-2026', { ytdGross: 30000, ytdRet: 3850 }).replace('HSA 50.00 700.00', 'HSA 50.00 750.00')).payslips;
    expect(checkPayslips([third, second, a])).toEqual([]);
  });

  it('pairs net pay with a deposit of the same amount within a week', () => {
    const [a] = parsePayslips(text).payslips;
    const [b] = parsePayslips(later('03-Jul-2026')).payslips;
    const deposits = [
      { id: 1, date: '2026-06-19', amount: 1249 },
      { id: 2, date: '2026-07-20', amount: 1249 },
    ];
    expect(matchDeposits([a, b], deposits)).toEqual({
      matched: [{ payDate: '2026-06-19', depositId: 1, date: '2026-06-19' }],
      unmatched: ['2026-07-03'],
    });
  });
});

describe('the match and payroll saving', () => {
  const rules = [
    { from: '2020-01-01', rate: 50, upTo: 8, guaranteed: 0 },
    { from: '2026-01-01', rate: 100, upTo: 5, guaranteed: 3 },
  ];

  it('matches what you put in up to the limit, plus any guaranteed share', () => {
    expect(matchOn(rules, '2025-06-01', 1000, 100)).toBe(40); // 50% of 8%
    expect(matchOn(rules, '2025-06-01', 1000, 30)).toBe(15); // 50% of 3%
    expect(matchOn(rules, '2026-06-01', 1000, 100)).toBe(80); // 5% + 3%
    expect(matchOn([], '2026-06-01', 1000, 100)).toBe(0);
  });

  it('turns the latest payslip into a monthly figure and each year into totals', () => {
    const p = parsePayslip(text);
    const month = payrollPerMonth([p], rules);
    // (250 + 50 + match 2,000 × 8% = 160) × 26 / 12
    expect(month).toMatchObject({ asOf: '2026-06-19', retirement: 541.67, hsa: 108.33, match: 346.67, total: 996.67 });
    expect(payrollByYear([p], rules)).toEqual([
      { pending: 0, pendingMonth: '2026-06', year: 2026, asOf: '2026-06-19', complete: false, gross: 26000, retirement: 3350, hsa: 650, match: 2080, employerHsa: 0, total: 6080 },
    ]);
    expect(payrollPerMonth([], rules)).toBeNull();
  });

  it('splits pay into taxes, saving, other deductions and take-home, by month and year', () => {
    const p = parsePayslip(text);
    expect(p).toMatchObject({ taxes: 400, imputed: 1 });
    const old = { ...p, payDate: '2026-05-01', id: '2026-05-01', taxes: null };
    const { rows, missing } = paycheckBreakdown([old, p, { ...p, payDate: '2026-06-30' }], rules);
    // Pay 1,999 = taxes 400 + retirement 250 + HSA 50 + other 50 + net 1,249; match 100 + 60.
    expect(rows).toEqual([
      { key: '2026-06', paychecks: 2, pay: 3998, taxes: 800, retirement: 500, hsa: 100, other: 100, net: 2498, nonpayroll: 0, match: 320, matchLater: 0 },
    ]);
    expect(missing).toBe(1);
    expect(paycheckBreakdown([p], rules, { by: 'year' }).rows[0]).toMatchObject({ key: '2026', pay: 1999 });
    // A guaranteed share paid the next January is in the match and also called out.
    const january = [{ from: '2026-01-01', rate: 100, upTo: 5, guaranteed: 3, paid: 'january' }];
    expect(paycheckBreakdown([p], january).rows[0]).toMatchObject({ match: 160, matchLater: 60 });
    // The match alone: what's paid that month, and the guaranteed share the next January.
    expect(matchByMonth([p], rules)).toEqual({ '2026-06': 160 });
    expect(matchByMonth([p], january)).toEqual({ '2026-06': 100, '2027-01': 60 });
    const total = payrollByMonth([p], rules)['2026-06'];
    expect(total - matchByMonth([p], rules)['2026-06']).toBe(300); // retirement 250 + HSA 50
    // The employer's January HSA lump is payroll saving and employer money, in that January.
    const hsa = { 2026: 600, 2027: 500 };
    expect(payrollByMonth([p], rules, hsa)).toMatchObject({ '2026-01': 600, '2026-06': total, '2027-01': 500 });
    expect(matchByMonth([p], rules, hsa)).toEqual({ '2026-01': 600, '2026-06': 160, '2027-01': 500 });
    expect(payrollByYear([p], rules, '2026-12-09', hsa)[0]).toMatchObject({ employerHsa: 600, total: 6080 + 600 });
    expect(payrollPerMonth([p], rules, hsa)).toMatchObject({ employerHsa: 50, total: 996.67 + 50 });
    // Taxes and other deductions (not retirement or HSA) are what gross adds back.
    expect(withheldByMonth([old, p, { ...p, payDate: '2026-06-30' }])).toEqual({ months: { '2026-06': 900 }, missing: 1 });
  });

  it("keeps an expense reimbursement paid with the check out of take-home and benefits", () => {
    const withExpense = parsePayslip(text
      .replace('Net Payment 1,249.00 16,237.00', 'Nonpayroll Payment 300.00 300.00\nNet Payment 1,549.00 16,537.00'));
    expect(withExpense).toMatchObject({ net: 1549, nonpayroll: 300, balanced: true });
    // Same split as without it: other 50, take-home 1,249, with the 300 called out.
    expect(paycheckBreakdown([withExpense], rules).rows[0]).toMatchObject({ other: 50, net: 1249, nonpayroll: 300 });
    expect(withheldByMonth([withExpense]).months['2026-06']).toBe(450);
  });

  it('saves the non-payroll payment with the payslip', async () => {
    const db = await makeDb();
    const p = parsePayslip(text.replace('Net Payment 1,249.00 16,237.00', 'Nonpayroll Payment 100.00 100.00\nNet Payment 1,349.00 16,337.00'));
    await savePayslip(db, p);
    expect((await getPayslips(db))[0]).toMatchObject({ net: 1349, nonpayroll: 100 });
  });

  it('adds up the match paycheck by paycheck when the whole year is saved', () => {
    const slip = (payDate, n) => ({
      id: payDate, payDate, periodStart: null, periodEnd: null, periods: 26, salary: null, net: null,
      gross: { current: 1000, ytd: 1000 * n }, retirement: { current: 100, ytd: 100 * n }, hsa: { current: 0, ytd: 0 },
    });
    const changed = [{ from: '2026-01-01', rate: 50, upTo: 8, guaranteed: 0 }, { from: '2026-07-01', rate: 100, upTo: 5, guaranteed: 0 }];
    // 50% of 8% on the June paycheck (40), then 100% of 5% on July's (50).
    expect(payrollByYear([slip('2026-06-19', 1), slip('2026-07-03', 2)], changed)[0].match).toBe(90);
    // With only the July payslip, the July rule covers its year to date.
    expect(payrollByYear([slip('2026-07-03', 2)], changed)[0].match).toBe(100);
  });

  it('counts a guaranteed share paid the next January in that January', () => {
    const p = parsePayslip(text);
    const january = [rules[0], { ...rules[1], paid: 'january' }];
    // 250 + 50 + 100 matched in June; the 3% (60) lands in January 2027.
    expect(payrollByMonth([p], january)).toEqual({ '2026-06': 400, '2027-01': 60 });
    const [year] = payrollByYear([p], january, '2026-12-07');
    expect(year).toMatchObject({ match: 2080, pending: 780, pendingMonth: '2027-01' });
    expect(payrollByYear([p], january, '2027-02-01')[0].pending).toBe(0);
  });

  it('adds up each calendar month by pay date', () => {
    const p = parsePayslip(text);
    expect(payrollByMonth([p, { ...p, payDate: '2026-06-30' }, { ...p, payDate: '2026-07-03' }], rules))
      .toEqual({ '2026-06': 920, '2026-07': 460 });
  });
});

describe('saved payslips and match rules', () => {
  it('saves, replaces by pay date and deletes', async () => {
    const db = await makeDb();
    const p = parsePayslip(text);
    await savePayslip(db, p);
    await savePayslip(db, { ...p, gross: { current: 2100, ytd: 26100 } });
    const saved = await getPayslips(db);
    expect(saved).toHaveLength(1);
    expect(saved[0]).not.toHaveProperty('items');
    expect(saved[0].gross.current).toBe(2100);
    await deletePayslip(db, '2026-06-19');
    expect(await getPayslips(db)).toEqual([]);

    const { payslips } = parsePayslips([text, text].join('\n'));
    await savePayslips(db, payslips);
    expect((await getPayslips(db)).map((s) => s.id)).toEqual(['2026-06-19', '2026-06-19#2']);
    await deletePayslip(db, '2026-06-19#2');
    expect((await getPayslips(db)).map((s) => s.id)).toEqual(['2026-06-19']);

    await setMatchRules(db, [{ from: '2026-01-01', rate: '100', upTo: '5%', guaranteed: '3' }]);
    expect(await getMatchRules(db)).toEqual([{ from: '2026-01-01', rate: 100, upTo: 5, guaranteed: 3, paid: 'paycheck' }]);
    await setMatchRules(db, [{ from: '2026-01-01', rate: 100, upTo: 5, guaranteed: 3, paid: 'january' }]);
    expect((await getMatchRules(db))[0].paid).toBe('january');
    await expect(setMatchRules(db, [{ from: '', rate: 1, upTo: 1, guaranteed: 0 }])).rejects.toThrow(/date it started/);
  });
});

describe('employer HSA contribution', () => {
  it('saves a yearly amount and rejects bad input', async () => {
    const db = makeDb();
    expect(await getEmployerHsa(db)).toEqual({});
    await setEmployerHsa(db, { 2026: '$600', 2027: '500', '': '' });
    expect(await getEmployerHsa(db)).toEqual({ 2026: 600, 2027: 500 });
    await expect(setEmployerHsa(db, { 26: 600 })).rejects.toThrow('year');
    await expect(setEmployerHsa(db, { 2026: 'lots' })).rejects.toThrow('dollars');
    await setEmployerHsa(db, {});
    expect(await getEmployerHsa(db)).toEqual({});
  });
});

describe('pay the match is figured on', () => {
  it('counts salary and bonuses, not reimbursements or imputed income', () => {
    const withExtras = text
      .replace('Gross Earnings 2,000.00 26,000.00', 'Gross Earnings 3,501.00 27,501.00')
      .replace('Annual Bonus 2,000.00', 'Annual Bonus 1,000.00 3,000.00\nTuition Reimb 500.00 500.00\nGroup Life Adj 1.00 13.00');
    const p = parsePayslip(withExtras);
    // Salary 2,000 + bonus 1,000; tuition and group life left out.
    expect(p.matchablePay).toEqual({ current: 3000, ytd: 27000 });
    expect(matchPay(p)).toBe(3000);
    const rules = [{ from: '2026-01-01', rate: 100, upTo: 5, guaranteed: 0 }];
    // 5% of salary and bonus (3,000): 250 put in is 8.3%, over the 5% cap.
    expect(matchByMonth([p], rules)).toEqual({ '2026-06': 150 });
    // A payslip saved before this was kept falls back to gross.
    expect(matchPay({ ...p, matchablePay: undefined })).toBe(3501);
  });
});
