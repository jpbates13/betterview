import { describe, expect, it } from 'vitest';
import { accountSeries, bandTotals, categorySeries, changeBetween, rangeStart } from '../src/db/netWorthSeries.js';

const acct = (category, name, balance, group = 'asset') => ({ group, category, name, balance, type: '', mask: '', updated: '', institution: 'Bank' });

const snap = (date, { cash, invest, home, card, loan, outside = 0 }) => ({
  date,
  source: 'fidelity',
  netWorth: cash + invest + home + card + loan + outside,
  outside,
  outsideByAccount: outside ? { HSA: outside } : {},
  categories: [
    { group: 'asset', name: 'Cash equivalents', total: cash },
    { group: 'asset', name: 'Investments', total: invest },
    { group: 'asset', name: 'Real estate', total: home },
    { group: 'liability', name: 'Credit cards', total: card },
    { group: 'liability', name: 'Loans', total: loan },
  ],
  accounts: [
    acct('Cash equivalents', 'Checking', cash),
    acct('Investments', 'Brokerage 1', invest),
    acct('Real estate', 'Home', home),
    acct('Credit cards', 'Card 1', card, 'liability'),
    acct('Loans', 'Mortgage', loan, 'liability'),
  ],
});

const a = snap('2026-01-01', { cash: 1000, invest: 10000, home: 100000, card: -50, loan: -80000, outside: 500 });
const b = snap('2026-04-01', { cash: 1500, invest: 12000, home: 100000, card: -150, loan: -79000, outside: 600 });
const manual = { date: '2026-02-01', source: 'manual', netWorth: 32000, categories: [], accounts: [] };

describe('net worth series', () => {
  it('totals a snapshot by category, with outside accounts as their own band', () => {
    expect(bandTotals(a)).toEqual({
      'Cash equivalents': 1000, Investments: 10000, 'Real estate': 100000, 'Credit cards': -50, Loans: -80000, 'Outside Fidelity': 500,
    });
  });

  it('files unknown categories under other assets or debts, and uses accounts when a category has no total', () => {
    const point = {
      categories: [{ group: 'asset', name: 'Vehicles', total: 9000 }],
      accounts: [acct('Crypto', 'Coins', 300), acct('Crypto', 'More coins', 200), acct('Personal loans', 'Loan', -1000, 'liability')],
    };
    expect(bandTotals(point)).toEqual({ 'Other assets': 9500, 'Other debts': -1000 });
  });

  it('charts only snapshots and drops bands that are always zero', () => {
    const { bands, rows } = categorySeries([a, manual, b]);
    expect(rows.map((r) => r.date)).toEqual(['2026-01-01', '2026-04-01']);
    expect(bands.map((x) => x.key)).toEqual(['Cash equivalents', 'Investments', 'Real estate', 'Outside Fidelity', 'Credit cards', 'Loans']);
    expect(rows[1]).toMatchObject({ Investments: 12000, Loans: -79000, netWorth: b.netWorth });
  });

  it('breaks the change between two snapshots down by category and account', () => {
    const result = changeBetween(a, b);
    expect(result.total).toBe(b.netWorth - a.netWorth);
    expect(result.bands.map((x) => [x.key, x.change])).toEqual([
      ['Cash equivalents', 500], ['Investments', 2000], ['Outside Fidelity', 100], ['Credit cards', -100], ['Loans', 1000],
    ]);
    expect(result.bands.reduce((s, x) => s + x.change, 0)).toBe(result.total);
    expect(result.accounts.map((x) => [x.name, x.change])).toEqual([
      ['Brokerage 1', 2000], ['Mortgage', 1000], ['Checking', 500], ['Card 1', -100], ['HSA', 100],
    ]);
  });

  it('counts an account that appears or disappears from zero', () => {
    const c = { ...b, accounts: [...b.accounts.filter((x) => x.name !== 'Card 1'), acct('Investments', 'New IRA', 700)] };
    const byName = Object.fromEntries(changeBetween(b, c).accounts.map((x) => [x.name, x]));
    expect(byName['New IRA']).toMatchObject({ before: null, after: 700, change: 700 });
    expect(byName['Card 1']).toMatchObject({ before: -150, after: null, change: 150 });
  });

  it("follows one account's balance across snapshots", () => {
    expect(accountSeries([a, manual, b], 'Brokerage 1||Bank')).toEqual([
      { date: '2026-01-01', balance: 10000 }, { date: '2026-04-01', balance: 12000 },
    ]);
    expect(accountSeries([a, b], 'outside|HSA')).toEqual([
      { date: '2026-01-01', balance: 500 }, { date: '2026-04-01', balance: 600 },
    ]);
  });

  it('works out where each chart range starts', () => {
    expect(rangeStart('2026-12-07', '1m')).toBe('2026-11-07');
    expect(rangeStart('2026-12-07', 'ytd')).toBe('2026-01-01');
    expect(rangeStart('2026-12-07', '5y')).toBe('2021-12-07');
    expect(rangeStart('2026-12-07', 'all')).toBeNull();
  });
});
