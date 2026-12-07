import { writeFileSync } from 'node:fs';
import { strFromU8, unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { makeDb } from './testDb.js';
import * as q from '../src/dbQueries.js';
import { linkReimbursement } from '../src/db/features.js';
import { importAccountBalances, saveNetWorthSnapshot, setLoanOrigin, setLoanRate, setNetWorthGoal } from '../src/db/netWorth.js';
import { savePayslips, setMatchRules } from '../src/db/payslips.js';
import { buildReport } from '../src/db/report.js';
import { reportSheets, reportWorkbook } from '../src/export/workbook.js';
import { columnLetter, writeXlsx } from '../src/export/xlsx.js';
import { pdfMoney, reportPdf } from '../src/export/pdf.js';

// Made-up figures for a made-up person.
const seed = async () => {
  const db = makeDb();
  await q.bootstrapSchema(db);
  const tx = (date, description, amount, category, account = 'Sample Checking') => q.createTransaction(db, { date, description, amount, account, category });
  for (const month of ['2026-01', '2026-02', '2026-03']) {
    await tx(`${month}-05`, 'EXAMPLE CORP PAYROLL', 3000, 'Income');
    await tx(`${month}-19`, 'EXAMPLE CORP PAYROLL', 3000, 'Income');
    await tx(`${month}-01`, 'SAMPLE APARTMENTS', -1500, 'Home');
    await tx(`${month}-10`, 'CORNER GROCER', -400, 'Food', 'Sample Card');
    await tx(`${month}-12`, 'STREAMING CO', -15, 'Entertainment', 'Sample Card');
    await tx(`${month}-20`, 'TRANSFER TO SAVINGS', -1000, 'Transfers');
  }
  const { id: dinner } = await tx('2026-02-14', 'BISTRO', -120, 'Food', 'Sample Card');
  const { id: payback } = await tx('2026-02-16', 'FRIEND PAYS BACK', 60, 'Reimbursement');
  await linkReimbursement(db, payback, dinner);
  await tx('2025-12-20', 'OUT OF RANGE', -999, 'Shopping');

  const slip = (payDate) => ({
    payDate, periodStart: payDate, periodEnd: payDate, periods: 26, salary: null,
    gross: { current: 4000, ytd: 4000 }, retirement: { current: 400, ytd: 400 }, hsa: { current: 50, ytd: 50 },
    net: 3000, taxes: 450, imputed: 0,
  });
  await savePayslips(db, ['2026-01-05', '2026-01-19', '2026-02-05', '2026-02-19', '2026-03-05', '2026-03-19'].map(slip));
  await setMatchRules(db, [{ from: '2026-01-01', rate: 100, upTo: 5, guaranteed: 3, paid: 'january' }]);

  const snapshot = (date, cash, invest) => ({
    date, netWorth: cash + invest + 300000 - 240000, assets: cash + invest + 300000, liabilities: -240000,
    categories: [
      { group: 'asset', name: 'Cash equivalents', total: cash }, { group: 'asset', name: 'Investments', total: invest },
      { group: 'asset', name: 'Real estate', total: 300000 }, { group: 'liability', name: 'Loans', total: -240000 },
    ],
    accounts: [
      { group: 'asset', category: 'Cash equivalents', name: 'Sample Checking', mask: '0001', institution: 'Sample Bank', type: 'Checking', balance: cash },
      { group: 'asset', category: 'Investments', name: 'Sample 401(k)', mask: '0002', institution: 'Sample Bank', type: '401k', balance: invest },
      { group: 'asset', category: 'Real estate', name: 'Sample Home', mask: '', institution: 'Sample Bank', type: 'Residence', balance: 300000 },
      { group: 'liability', category: 'Loans', name: 'Sample Mortgage', mask: '0003', institution: 'Sample Bank', type: 'Mortgage', balance: -240000 },
    ],
  });
  await saveNetWorthSnapshot(db, snapshot('2025-12-31', 10000, 50000));
  await saveNetWorthSnapshot(db, snapshot('2026-01-31', 11000, 52000));
  await saveNetWorthSnapshot(db, snapshot('2026-02-28', 12500, 53000));
  await saveNetWorthSnapshot(db, snapshot('2026-03-31', 14000, 55500));
  await importAccountBalances(db, 'Sample Pension', [{ date: '2025-12-31', netWorth: 5000 }, { date: '2026-03-31', netWorth: 5300 }]);
  await setLoanRate(db, 6);
  await setLoanOrigin(db, { date: '2025-06-01', amount: 245000, termYears: 30 });
  await setNetWorthGoal(db, { amount: 500000, label: 'Half a million' });
  return db;
};

describe('buildReport', () => {
  it('gathers the period with the same rules as the pages', async () => {
    const db = await seed();
    const report = await buildReport(db, { start: '2026-01-01', end: '2026-03-31', today: '2026-04-02' });
    expect(report.months).toEqual(['2026-01', '2026-02', '2026-03']);
    // 3 × (1,500 + 400 + 15) + 120 dinner − 60 paid back; the transfer isn't spending.
    expect(report.summary).toMatchObject({ income: 18000, spent: 5805, saved: 12195, transactions: 20 });
    expect(report.monthly[1]).toMatchObject({ month: '2026-02', grossSpending: 2035, reimbursed: 60, spent: 1975 });
    // Payroll: 400 + 50 + match 200 a paycheck; the 3% guaranteed lands next January.
    expect(report.monthly[0].payroll).toBe(1300);
    expect(report.payroll.totals).toMatchObject({ paychecks: 6, gross: 24000, retirement: 2400, match: 1920 });
    expect(report.categories.map((c) => [c.category, c.net])).toEqual([['Home', 4500], ['Food', 1260], ['Entertainment', 45]]);
    expect(report.merchants[0]).toMatchObject({ merchant: 'Sample Apartments', count: 3, spent: 4500 });
    // Net worth includes the outside pension.
    expect(report.summary).toMatchObject({ netWorthStart: 125000, netWorthEnd: 134800, netWorthChange: 9800 });
    expect(report.netWorth.changes.map((m) => m.month)).toEqual(['2026-01', '2026-02', '2026-03']);
    expect(report.netWorth.snapshot.accounts.map((a) => a.name)).toContain('Sample Pension');
    expect(report.loan).toMatchObject({ balance: 240000, rate: 6 });
    expect(report.goal).toMatchObject({ amount: 500000 });
    expect(report.transactions.every((t) => t.date >= '2026-01-01' && t.date <= '2026-03-31')).toBe(true);
  });

  it('refuses a backwards range', async () => {
    const db = await seed();
    await expect(buildReport(db, { start: '2026-03-01', end: '2026-01-01' })).rejects.toThrow(/after/);
  });
});

describe('xlsx', () => {
  it('names columns past Z', () => {
    expect([0, 25, 26, 27, 701, 702].map(columnLetter)).toEqual(['A', 'Z', 'AA', 'AB', 'ZZ', 'AAA']);
  });

  it('writes typed cells, safe text and unique sheet names', () => {
    const bytes = writeXlsx([
      { name: 'Data', columns: [{ header: 'When', key: 'd', format: 'date' }, { header: 'What', key: 't' }, { header: 'Amount', key: 'n', format: 'money' }], rows: [{ d: '2026-01-02', t: 'A & <B>\u0001', n: -12.5 }] },
      { name: 'Data', columns: [{ header: 'x', key: 'x' }], rows: [] },
      { name: 'a/b:c', columns: [{ header: 'x', key: 'x' }], rows: [] },
    ]);
    const files = unzipSync(bytes);
    const workbook = strFromU8(files['xl/workbook.xml']);
    expect(workbook).toContain('name="Data"');
    expect(workbook).toContain('name="Data 2"');
    expect(workbook).toContain('name="a b c"');
    const sheet = strFromU8(files['xl/worksheets/sheet1.xml']);
    expect(sheet).toContain('<c r="A2" s="4"><v>46024</v></c>');
    expect(sheet).toContain('A &amp; &lt;B&gt;</t>');
    expect(sheet).toContain('<c r="C2" s="2"><v>-12.5</v></c>');
    expect(sheet).not.toContain('\u0001');
  });
});

describe('report files', () => {
  it('lays the report out as sheets and a PDF', async () => {
    const db = await seed();
    const report = await buildReport(db, { start: '2026-01-01', end: '2026-03-31', today: '2026-04-02' });
    const names = reportSheets(report).map((s) => s.name);
    expect(names).toEqual(expect.arrayContaining(['Summary', 'Monthly', 'Categories', 'Net worth by month', 'Balances', 'Payslips', 'Transactions']));
    const xlsx = reportWorkbook(report);
    expect(Object.keys(unzipSync(xlsx))).toContain(`xl/worksheets/sheet${names.length}.xml`);
    const pdf = reportPdf(report);
    expect(strFromU8(pdf.slice(0, 5))).toBe('%PDF-');
    expect(pdfMoney(-1234.5)).toBe('-$1,235');
    if (process.env.REPORT_SAMPLE_DIR) {
      writeFileSync(`${process.env.REPORT_SAMPLE_DIR}/sample.xlsx`, xlsx);
      writeFileSync(`${process.env.REPORT_SAMPLE_DIR}/sample.pdf`, pdf);
    }
  });
});
