import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { makeDb } from './testDb.js';
import {
  deletePayslip, getMatchRules, getPayslips, matchOn, parsePayslip, payrollByYear, payrollPerMonth, savePayslip, setMatchRules,
} from '../src/db/payslips.js';

const text = readFileSync(new URL('./fixtures/payslip.txt', import.meta.url), 'utf8');

describe('parsePayslip', () => {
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
  });

  it('copes with tabs and returns null for other text', () => {
    expect(parsePayslip(text.replace(/ (?=[\d,]+\.\d{2})/g, '\t'))?.retirement.ytd).toBe(3350);
    expect(parsePayslip('Net worth $1,000.00')).toBeNull();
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
      { year: 2026, asOf: '2026-06-19', complete: false, gross: 26000, retirement: 3350, hsa: 650, match: 2080, total: 6080 },
    ]);
    expect(payrollPerMonth([], rules)).toBeNull();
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

    await setMatchRules(db, [{ from: '2026-01-01', rate: '100', upTo: '5%', guaranteed: '3' }]);
    expect(await getMatchRules(db)).toEqual([{ from: '2026-01-01', rate: 100, upTo: 5, guaranteed: 3 }]);
    await expect(setMatchRules(db, [{ from: '', rate: 1, upTo: 1, guaranteed: 0 }])).rejects.toThrow(/date it started/);
  });
});
