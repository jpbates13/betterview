import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { detectImport } from '../src/db/importDetect.js';

const fixture = (name) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
const kind = (text, name) => detectImport(text, { name, today: '2026-12-07' }).kind;

describe('detectImport', () => {
  it('recognizes each kind of export', () => {
    expect(kind(fixture('payslip.txt'))).toBe('payslips');
    expect(kind(fixture('fidelity-net-worth.txt'))).toBe('fidelity');
    expect(kind(fixture('fidelity-net-worth-2026-12.txt'))).toBe('fidelity');
    expect(kind(fixture('credit-karma-home.txt'))).toBe('history');
    expect(kind(fixture('cash-balance-statement.txt'))).toBe('history');
    expect(kind('Date,Description,Amount\n2026-10-12,Coffee,-4.50\n2026-10-13,Pay,100', 'card.csv')).toBe('transactions');
    expect(kind('Spending Transactions:\nDate,Description,Amount\nOct-09-2026,Coffee,-4.50\nOct-10-2026,Lunch,-12', 'export.csv')).toBe('transactions');
  });

  it('reads a two-column date,amount CSV as dated totals', () => {
    const found = detectImport('Date,Balance\n2026-10-12,1234.56\n2026-11-12,1300', { name: 'balances.csv' });
    expect(found).toMatchObject({ kind: 'history', points: [{ date: '2026-10-12', netWorth: 1234.56 }, { date: '2026-11-12', netWorth: 1300 }] });
  });

  it("says when it doesn't know", () => {
    expect(kind('hello world')).toBe('unknown');
    expect(kind('   ')).toBe('unknown');
  });
});
