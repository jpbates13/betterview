import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { makeDb } from './testDb.js';
import * as q from '../src/dbQueries.js';
import { parseFidelityNetWorth, parseHistoryJson, parseNetWorthHistory } from '../src/db/netWorthParser.js';
import {
  addOutsideAccounts, balanceOn, getNetWorthGoal, setNetWorthGoal, deleteNetWorthPoint, getNetWorthHistory, getOutsideAccounts, importAccountBalances,
  importNetWorthPoints, pointBefore, saveNetWorthSnapshot, setAccountAddsToNetWorth, setNetWorthPoint,
} from '../src/db/netWorth.js';

// An anonymized copy of the Net worth page as copied from Fidelity Full View.
const page = readFileSync(new URL('./fixtures/fidelity-net-worth.txt', import.meta.url), 'utf8');

const freshDb = async () => {
  const db = makeDb();
  await q.bootstrapSchema(db);
  return db;
};

describe('Fidelity net worth page', () => {
  const parsed = parseFidelityNetWorth(page);

  it('reads the totals and the as-of date, ignoring nav and disclaimers', () => {
    expect(parsed.date).toBe('2026-10-12');
    expect(parsed.netWorth).toBe(94425);
    expect(parsed.assets).toBe(214500);
    expect(parsed.liabilities).toBe(-120075);
    expect(parsed.warnings).toEqual([]);
  });

  it('reads the category totals', () => {
    expect(parsed.categories.map((c) => [c.group, c.name, c.total])).toEqual([
      ['asset', 'Cash equivalents', 4500],
      ['asset', 'Investments', 60000],
      ['asset', 'Real estate', 150000],
      ['liability', 'Credit cards', -75],
      ['liability', 'Loans', -120000],
    ]);
  });

  it('reads every account line with its type, last digits and institution', () => {
    expect(parsed.accounts).toHaveLength(19);
    const byName = Object.fromEntries(parsed.accounts.map((a) => [a.name, a]));
    expect(byName['Cash Management']).toEqual({
      group: 'asset', category: 'Cash equivalents', name: 'Cash Management', balance: 3400,
      type: 'Cash management', mask: '1111', updated: 'Just now', institution: 'Fidelity Investments',
    });
    expect(byName['CHECKING C']).toMatchObject({ balance: 100, type: 'cash', updated: '144 weeks ago' });
    expect(byName['Acme Retirement Benefit Plan']).toMatchObject({ balance: null, type: 'Defined benefits', mask: '001' });
    expect(byName['(M) Home']).toMatchObject({ category: 'Real estate', balance: 150000, updated: '01/15/2025', institution: 'Manual Entry' });
    expect(byName['Card 2']).toMatchObject({ group: 'liability', balance: -50, type: 'CreditCard' });
    expect(byName['Card 3-1234']).toMatchObject({ balance: 0, institution: 'Sample Bank Online' });
    expect(byName['1 EXAMPLE STREET UNIT 2, SPRINGFIELD, MA 01101']).toMatchObject({ category: 'Loans', balance: -120000, type: 'Mortgage' });
  });

  it('copes with tabs and Windows line endings', () => {
    const messy = page.replace(/\n/g, '\r\n').replace('Card 2-$50.00CreditCard', 'Card 2\t-$50.00\tCreditCard\t');
    const again = parseFidelityNetWorth(messy);
    expect(again.accounts.find((a) => a.name === 'Card 2')).toMatchObject({ balance: -50, type: 'CreditCard', updated: '2 days ago' });
    expect(again.warnings).toEqual([]);
  });

  it('warns when the accounts do not add up to the totals', () => {
    const off = parseFidelityNetWorth(page.replace('ROTH IRA$12,000.00', 'ROTH IRA$12,100.00'));
    expect(off.warnings[0]).toMatch(/Asset accounts add up to 214600.00/);
  });

  it('returns null for text that is not the page', () => {
    expect(parseFidelityNetWorth('hello there')).toBeNull();
  });
});

// The same anonymized figures in the layout Fidelity switched to in Dec 2026: one field per line.
const pageDec2026 = readFileSync(new URL('./fixtures/fidelity-net-worth-2026-12.txt', import.meta.url), 'utf8');

describe('Fidelity net worth page, Dec 2026 layout', () => {
  const parsed = parseFidelityNetWorth(pageDec2026);

  it('reads the totals and the "As of Dec-03-2026" date', () => {
    expect(parsed.date).toBe('2026-12-03');
    expect(parsed.netWorth).toBe(94425);
    expect(parsed.assets).toBe(214500);
    expect(parsed.liabilities).toBe(-120075);
    expect(parsed.warnings).toEqual([]);
  });

  it('reads the same categories and accounts as the old layout', () => {
    const old = parseFidelityNetWorth(page);
    expect(parsed.categories).toEqual(old.categories);
    expect(parsed.accounts).toHaveLength(19);
    const oldByName = Object.fromEntries(old.accounts.map((a) => [a.name, a]));
    // Only the freshness text differs between the two fixtures.
    for (const { updated, ...rest } of parsed.accounts) {
      expect(updated).toBeTruthy();
      const { updated: _ignored, ...before } = oldByName[rest.name];
      expect(rest).toEqual(before);
    }
  });

  it('reads each block of lines into one account', () => {
    const byName = Object.fromEntries(parsed.accounts.map((a) => [a.name, a]));
    expect(byName['Cash Management']).toEqual({
      group: 'asset', category: 'Cash equivalents', name: 'Cash Management', balance: 3400,
      type: 'Cash management', mask: '1111', updated: 'Just now', institution: 'Fidelity Investments',
    });
    expect(byName['Acme Retirement Benefit Plan']).toMatchObject({ balance: null, type: 'Defined benefits', mask: '001', updated: '2 mins ago' });
    expect(byName['(M) Home']).toMatchObject({ category: 'Real estate', updated: '01/15/2025', institution: 'Manual Entry' });
    expect(byName['1 EXAMPLE STREET UNIT 2, SPRINGFIELD, MA 01101']).toMatchObject({
      group: 'liability', category: 'Loans', balance: -120000, type: 'Mortgage', institution: 'Example Home Loans - via Direct Web Access',
    });
  });

  it('copes with tabs and Windows line endings', () => {
    const again = parseFidelityNetWorth(pageDec2026.replace(/\n/g, '\r\n').replace('Card 2', 'Card 2\t'));
    expect(again.accounts).toHaveLength(19);
    expect(again.warnings).toEqual([]);
  });

  it('reads accounts copied as tab-separated table cells or with odd spaces', () => {
    const tabbed = pageDec2026
      .replace('Cash Management\n$3,400.00\nCash management\n - 1111\nJust now\n', 'Cash Management\t$3,400.00\tCash management - 1111\tJust now\n')
      .replace('Card 2\n-$50.00\nCreditCard\n2 mins ago\n', 'Card 2 \u2212$50.00 CreditCard 2 mins ago\n')
      .replace(/ /g, '\u00a0');
    const again = parseFidelityNetWorth(tabbed);
    expect(again.accounts).toEqual(parsed.accounts);
    expect(again.warnings).toEqual([]);
  });

  it('quotes the lines under the heading when it finds no accounts', () => {
    const odd = parseFidelityNetWorth(pageDec2026.replace(/Net worth accounts\nDownload\n[\s\S]*?Did you find/, 'Net worth accounts\nSomething new\nDid you find'));
    expect(odd.warnings.at(-1)).toMatch(/No account lines found.*"Something new"/);
  });

  it('warns when the accounts do not add up to the totals', () => {
    const off = parseFidelityNetWorth(pageDec2026.replace('ROTH IRA\n$12,000.00', 'ROTH IRA\n$12,100.00'));
    expect(off.warnings[0]).toMatch(/Asset accounts add up to 214600.00/);
  });
});

describe('pasted net worth history', () => {
  it('reads a date and a figure per line in common formats', () => {
    const { points, skipped } = parseNetWorthHistory([
      'Date\tNet worth',
      '10/12/2026\t$123,456.78',
      '2026-07-14, 122982.55',
      'Jan 31, 2025 $250,000',
      'Oct-09-2024 -$1,200.50',
      'not a row 123',
    ].join('\n'));
    expect(points).toEqual([
      { date: '2024-10-09', netWorth: -1200.5 },
      { date: '2025-01-31', netWorth: 250000 },
      { date: '2026-07-14', netWorth: 122982.55 },
      { date: '2026-10-12', netWorth: 123456.78 },
    ]);
    expect(skipped).toEqual(['not a row 123']);
  });

  it('reads month-only dates as month ends and abbreviated amounts', () => {
    const { points, skipped } = parseNetWorthHistory([
      'Jan 2023 $250K',
      "February '23\t$1.25M",
      '03/2023 251,000',
      '2023-04: $252,500.50',
      'Dec 12, 2023 $260,000',
    ].join('\n'));
    expect(points).toEqual([
      { date: '2023-01-31', netWorth: 250000 },
      { date: '2023-02-28', netWorth: 1250000 },
      { date: '2023-03-31', netWorth: 251000 },
      { date: '2023-04-30', netWorth: 252500.5 },
      { date: '2023-12-12', netWorth: 260000 },
    ]);
    expect(skipped).toEqual([]);
  });

  it('keeps only the hovered chart point from a copied Credit Karma page', () => {
    const page = readFileSync(new URL('./fixtures/credit-karma-home.txt', import.meta.url), 'utf8');
    expect(parseNetWorthHistory(page)).toEqual({ points: [{ date: '2025-06-30', netWorth: 60450 }], skipped: [] });
  });

  it('finds the longest dated series in pasted chart JSON', () => {
    const response = JSON.stringify({
      data: {
        netWorth: {
          current: { amount: 350000 },
          accounts: [{ name: 'Checking', balance: 500 }],
          transactions: [1, 2, 3, 4, 5].map((d) => ({ date: `2024-05-0${d}`, amount: -10 })),
          history: [
            { date: '2024-01-31T00:00:00Z', netWorth: { amount: 200000 }, assets: { amount: 400000 } },
            { date: '2024-02-29T00:00:00Z', netWorth: { amount: 205000.5 }, assets: { amount: 405000 } },
            { date: '2024-03-31T00:00:00Z', netWorth: { amount: 199000 }, assets: { amount: 401000 } },
          ],
        },
      },
    });
    expect(parseNetWorthHistory(response).points).toEqual([
      { date: '2024-01-31', netWorth: 200000 },
      { date: '2024-02-29', netWorth: 205000.5 },
      { date: '2024-03-31', netWorth: 199000 },
    ]);
  });

  it('reads timestamp/value pairs and plain value fields', () => {
    expect(parseHistoryJson(JSON.stringify([[Date.UTC(2024, 0, 31), 100], [Date.UTC(2024, 1, 29), 110]])).points).toEqual([
      { date: '2024-01-31', netWorth: 100 },
      { date: '2024-02-29', netWorth: 110 },
    ]);
    expect(parseHistoryJson(JSON.stringify({ points: [{ x: 1706659200, y: '250,000' }, { x: 1709164800, y: '251,000' }] })).points).toEqual([
      { date: '2024-01-31', netWorth: 250000 },
      { date: '2024-02-29', netWorth: 251000 },
    ]);
    expect(parseHistoryJson('{"no": "series"}')).toBeNull();
    expect(parseHistoryJson('not json')).toBeNull();
  });

  it('reads year-end balances from a statement with a column per year', () => {
    const statement = readFileSync(new URL('./fixtures/cash-balance-statement.txt', import.meta.url), 'utf8');
    expect(parseNetWorthHistory(statement).points).toEqual([
      { date: '2022-12-31', netWorth: 1000 },
      { date: '2023-12-31', netWorth: 4000 },
      { date: '2024-12-31', netWorth: 8000 },
      { date: '2025-12-31', netWorth: 12000 },
      { date: '2026-09-30', netWorth: 12500 },
    ]);
  });

  it('pairs a date with the figure on the next line', () => {
    const { points } = parseNetWorthHistory('Jul 14, 2026\n$122,982.55\nJul 15, 2026\n$123,100.00');
    expect(points).toEqual([
      { date: '2026-07-14', netWorth: 122982.55 },
      { date: '2026-07-15', netWorth: 123100 },
    ]);
  });
});

describe('net worth history storage', () => {
  it('saves a pasted snapshot with its accounts and replaces it on re-paste', async () => {
    const db = await freshDb();
    const parsed = parseFidelityNetWorth(page);
    await saveNetWorthSnapshot(db, parsed);
    await saveNetWorthSnapshot(db, { ...parsed, netWorth: 95000 });
    const history = await getNetWorthHistory(db);
    expect(history).toHaveLength(1);
    expect(history[0]).toMatchObject({ date: '2026-10-12', netWorth: 95000, source: 'fidelity', assets: 214500 });
    expect(history[0].accounts).toHaveLength(19);
  });

  it('backfills hand-entered figures without touching pasted snapshots', async () => {
    const db = await freshDb();
    await saveNetWorthSnapshot(db, parseFidelityNetWorth(page));
    const result = await importNetWorthPoints(db, [
      { date: '2026-01-01', netWorth: 300000 },
      { date: '2026-10-12', netWorth: 1 },
    ]);
    expect(result).toEqual({ added: 1, updated: 0, keptSnapshots: 1 });
    expect((await importNetWorthPoints(db, [{ date: '2026-01-01', netWorth: 301000 }])).updated).toBe(1);

    const history = await getNetWorthHistory(db);
    expect(history.map((p) => [p.date, p.netWorth, p.source])).toEqual([
      ['2026-01-01', 301000, 'manual'],
      ['2026-10-12', 94425, 'fidelity'],
    ]);
    await expect(setNetWorthPoint(db, { date: '2026-10-12', netWorth: 5 })).rejects.toThrow(/pasted Fidelity snapshot/);
  });

  it('edits, moves and deletes a hand-entered figure', async () => {
    const db = await freshDb();
    await setNetWorthPoint(db, { date: '2026-02-01', netWorth: '$310,000.50' });
    const [point] = await getNetWorthHistory(db);
    await setNetWorthPoint(db, { id: point.id, date: '2026-03-01', netWorth: 320000 });
    let history = await getNetWorthHistory(db);
    expect(history.map((p) => [p.date, p.netWorth])).toEqual([['2026-03-01', 320000]]);
    await deleteNetWorthPoint(db, history[0].id);
    history = await getNetWorthHistory(db);
    expect(history).toEqual([]);
  });

  it('finds the point to compare against', () => {
    const history = [
      { date: '2025-10-01', netWorth: 1 },
      { date: '2026-07-01', netWorth: 2 },
      { date: '2026-10-12', netWorth: 3 },
    ];
    expect(pointBefore(history, 90).date).toBe('2026-07-01');
    expect(pointBefore(history, 365).date).toBe('2025-10-01');
    expect(pointBefore(history.slice(2), 90)).toBeNull();
  });
});

describe('accounts outside Fidelity', () => {
  const balances = [{ date: '2026-01-01', balance: 100 }, { date: '2026-01-11', balance: 200 }];

  it('draws a straight line between balances, holds the last, and adds nothing before the first', () => {
    expect(balanceOn(balances, '2025-12-31')).toBeNull();
    expect(balanceOn(balances, '2026-01-01')).toBe(100);
    expect(balanceOn(balances, '2026-01-06')).toBe(150);
    expect(balanceOn(balances, '2026-03-01')).toBe(200);
  });

  it('adds included accounts to every recorded total', () => {
    const history = [
      { id: 1, date: '2025-12-01', netWorth: 1000 },
      { id: 2, date: '2026-01-06', netWorth: 2000 },
    ];
    const accounts = [
      { account: 'HSA', include: true, balances },
      { account: 'Checking', include: false, balances: [{ date: '2020-01-01', balance: 999 }] },
    ];
    const combined = addOutsideAccounts(history, accounts);
    expect(combined.map((p) => [p.date, p.recorded, p.outside, p.netWorth])).toEqual([
      ['2025-12-01', 1000, 0, 1000],
      ['2026-01-06', 2000, 150, 2150],
    ]);
    expect(combined[1].outsideByAccount).toEqual({ HSA: 150 });
  });

  it('imports an account history and remembers whether it counts', async () => {
    const db = await freshDb();
    expect(await importAccountBalances(db, 'Pension', [{ date: '2024-12-31', netWorth: 8000 }, { date: '2025-12-31', netWorth: 12000 }])).toBe(2);
    await importAccountBalances(db, 'Pension', [{ date: '2025-12-31', netWorth: 12001 }]);
    let [pension] = await getOutsideAccounts(db);
    expect(pension).toEqual({
      account: 'Pension',
      include: true,
      balances: [{ date: '2024-12-31', balance: 8000 }, { date: '2025-12-31', balance: 12001 }],
    });
    await setAccountAddsToNetWorth(db, 'Pension', false);
    [pension] = await getOutsideAccounts(db);
    expect(pension.include).toBe(false);
  });
});

describe('net worth goal', () => {
  it('saves, reads and clears the goal', async () => {
    const db = await freshDb();
    expect(await getNetWorthGoal(db)).toBeNull();
    await setNetWorthGoal(db, { amount: '$500,000', label: 'Half a million' });
    expect(await getNetWorthGoal(db)).toEqual({ amount: 500000, label: 'Half a million' });
    await expect(setNetWorthGoal(db, { amount: 'lots' })).rejects.toThrow(/goal amount/);
    await setNetWorthGoal(db, null);
    expect(await getNetWorthGoal(db)).toBeNull();
  });
});
